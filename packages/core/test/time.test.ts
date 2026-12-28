import { expect, test } from 'vitest';
import { addDays, localDateTime, sendDeadline } from '../src/index.js';

test('the issue date is the local date, not the UTC date', () => {
  const at = new Date('2026-12-31T21:30:00Z');
  expect(localDateTime('SA', at)).toEqual({ date: '2027-01-01', time: '00:30:00' });
  expect(localDateTime('AE', at)).toEqual({ date: '2027-01-01', time: '01:30:00' });
});

test('a Saudi consumer invoice has 24 hours and a UAE invoice has 14 days from the supply', () => {
  const issued = new Date('2026-12-28T07:00:00Z');
  const limit = (country: 'SA' | 'AE', buyerType: 'business' | 'consumer') =>
    sendDeadline({ country, buyerType, supplyDate: '2026-12-20' }, issued)?.toISOString();
  expect(limit('SA', 'consumer')).toBe('2026-12-29T07:00:00.000Z');
  expect(limit('SA', 'business')).toBeUndefined();
  expect(limit('AE', 'business')).toBe('2027-01-03T19:59:59.000Z');
  expect(addDays('2026-12-28', 14)).toBe('2027-01-11');
});
