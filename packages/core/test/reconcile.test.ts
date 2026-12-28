import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { type OwnEntry, reconcile, type StatementEntry } from '../src/index.js';

const mine = (number: string, change: Partial<OwnEntry> = {}): OwnEntry => ({
  invoiceId: `id-${number}`,
  number,
  uuid: `uuid-${number}`,
  status: 'accepted',
  date: '2026-12-01',
  currency: 'AED',
  tax: '5.00',
  total: '105.00',
  ...change,
});
const theirs = ({ invoiceId: _, status: __, ...entry }: OwnEntry): StatementEntry => entry;
const kinds = (ours: OwnEntry[], other: StatementEntry[]) =>
  reconcile(ours, other).differences.map((one) => [one.kind, one.number, one.field, one.ours, one.theirs]);

describe('comparing with the other side', () => {
  test('the same list gives no difference, in any order', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.nat(10_000), { maxLength: 50 }), (numbers) => {
        const ours = numbers.map((number) => mine(`INV-${number}`));
        expect(reconcile(ours, ours.map(theirs).reverse())).toEqual({
          matching: ours.length,
          differences: [],
        });
      }),
    );
  });

  test('finds what is missing on either side', () => {
    expect(kinds([mine('A'), mine('B')], [theirs(mine('B')), theirs(mine('C'))])).toEqual([
      ['missing_here', 'C', null, null, '105.00'],
      ['missing_there', 'A', null, '105.00', null],
    ]);
  });

  test('an invoice that waits for its answer may be missing there', () => {
    expect(kinds([mine('A', { status: 'issued' }), mine('B', { status: 'rejected' })], [])).toEqual([]);
  });

  test('says so when they accepted it and we do not know that', () => {
    expect(kinds([mine('A', { status: 'issued' })], [theirs(mine('A'))])).toEqual([
      ['different', 'A', 'status', 'no answer yet', 'accepted'],
    ]);
  });

  test('finds an invoice that is there twice, under the same ID or a new one', () => {
    const [entry, again] = [theirs(mine('A')), { ...theirs(mine('A')), uuid: 'other' }];
    expect(kinds([mine('A')], [entry, entry])).toEqual([['doubled', 'A', null, '1', '2']]);
    expect(kinds([mine('A')], [entry, again])).toEqual([['doubled', 'A', null, '1', '2']]);
  });

  test('finds one changed cent, but 105 and 105.00 are the same', () => {
    expect(kinds([mine('A')], [{ ...theirs(mine('A')), total: '105.01' }])).toEqual([
      ['different', 'A', 'total', '105.00', '105.01'],
    ]);
    expect(kinds([mine('A')], [{ number: 'A', total: '105' }])).toEqual([]);
  });
});
