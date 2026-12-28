import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { InvoiceModel } from '@gulf/core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import type { Config } from '../src/config/config.js';
import { AiHelper } from '../src/modules/fixes/ai-helper.js';

/** Plays the Claude API, so this test costs nothing and needs no key. */
let server: Server;
let helper: AiHelper;
let answer: object;
let status = 200;
const asked: any[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => (body += part));
    request.on('end', () => {
      asked.push(JSON.parse(body));
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  vi.stubEnv('ANTHROPIC_API_KEY', 'not-a-real-key');
  const AI_URL = `http://localhost:${(server.address() as AddressInfo).port}`;
  helper = new AiHelper({ AI_HELPER: true, AI_MODEL: 'claude-opus-5-6', AI_URL } as Config);
});
afterAll(() => {
  vi.unstubAllEnvs();
  server.close();
});

const reply = (text: string, stop_reason = 'end_turn') => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-6',
  content: [{ type: 'text', text }],
  stop_reason,
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
});
const party = (name: string) => ({
  legalName: name,
  taxNumber: '100123456700003',
  registrationNumber: '654321',
  bankAccount: 'AE070331234567890123456',
  street: 'Corniche Road',
  city: 'Dubai',
  regionCode: 'DXB',
  country: 'AE',
});
const invoice = {
  country: 'AE',
  type: 'invoice',
  buyerType: 'business',
  number: 'INV-000777',
  issueDate: '2026-12-28',
  issueTime: '10:00:00',
  currency: 'AED',
  exchangeRate: '1',
  note: 'Private note',
  dueDate: null,
  transactionType: '00000000',
  seller: party('Creek Software LLC'),
  buyer: party('Corniche Trading LLC'),
  lines: [{ kind: 'service', name: 'Secret advice', unitPrice: '98765.43', quantity: '3', taxCategory: 'S' }],
  totals: { grandTotal: '311111.10' },
} as unknown as InvoiceModel;
const finding = { code: 'ibr-new', field: 'invoice', message: 'A new rule.' };

test('names, numbers and amounts never leave the server', async () => {
  answer = reply(JSON.stringify({ explanation: 'Add a date.', target: 'invoice', changes: [] }));
  await helper.explain(invoice, finding);
  const sent = JSON.stringify(asked.at(-1));
  for (const secret of [
    'Creek',
    'Corniche',
    'Secret advice',
    'Private note',
    '100123456700003',
    '654321',
    'AE0703',
    '98765',
    '311111',
    'INV-000777',
    'Dubai',
  ])
    expect(sent).not.toContain(secret);
  // It does learn the shape, which is enough to see a missing digit.
  expect(sent).toContain('999999999999999');
});

test('keeps a good suggestion and throws away every field it may not touch', async () => {
  answer = reply(
    JSON.stringify({
      explanation: 'Add a date.',
      target: 'invoice',
      changes: [
        { field: 'dueDate', value: '2027-01-27' },
        { field: 'lines.0.unitPrice', value: '1' },
        { field: 'currency', value: 'USD' },
        { field: 'constructor', value: 'x' },
        { field: 'transactionType', value: '00000000' },
      ],
    }),
  );
  expect(await helper.explain(invoice, finding)).toEqual({
    target: 'invoice',
    explanation: 'Add a date.',
    changes: [{ field: 'dueDate', label: 'Payment due', from: null, to: '2027-01-27' }],
  });
});

test('gives nothing after a refusal, a broken answer or an error', async () => {
  answer = reply('', 'refusal');
  expect(await helper.explain(invoice, finding)).toBeNull();
  answer = reply('{"explanation":', 'schema_enforcement_failed');
  expect(await helper.explain(invoice, finding)).toBeNull();
  status = 400;
  answer = { type: 'error', error: { type: 'invalid_request_error', message: 'No.' } };
  expect(await helper.explain(invoice, finding)).toBeNull();
});

test('is off by default', async () => {
  const off = new AiHelper({ AI_HELPER: false } as Config);
  expect(off.isOn).toBe(false);
  const count = asked.length;
  expect(await off.explain(invoice, finding)).toBeNull();
  expect(asked).toHaveLength(count);
});
