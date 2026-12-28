import { expect, test } from 'vitest';
import { isSigned, signMessage } from '../src/index.js';

test('a signed message is believed only when it is unchanged, recent and made with the same secret', () => {
  const now = Date.parse('2026-12-28T10:00:00Z');
  const header = signMessage('secret', '{"a":1}', now);
  expect(isSigned('secret', '{"a":1}', header, now)).toBe(true);
  expect(isSigned('secret', '{"a":2}', header, now)).toBe(false);
  expect(isSigned('other', '{"a":1}', header, now)).toBe(false);
  expect(isSigned('secret', '{"a":1}', header, now + 301_000)).toBe(false);
  expect(isSigned('secret', '{"a":1}', undefined, now)).toBe(false);
});
