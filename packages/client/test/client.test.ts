import { createHmac } from 'node:crypto';
import { expect, test } from 'vitest';
import { GulfClient, GulfError, verifyWebhook } from '../src/index.js';

/** Plays the server: gives the next answer and remembers each request. */
function client(...answers: (Response | Error)[]) {
  const requests: { url: string; key: string | null; method: string }[] = [];
  const fake = (async (url: string, options: RequestInit) => {
    requests.push({
      url,
      method: options.method!,
      key: new Headers(options.headers).get('idempotency-key'),
    });
    const answer = answers.shift()!;
    if (answer instanceof Error) throw answer;
    return answer;
  }) as unknown as typeof fetch;
  const gulf = new GulfClient({
    apiKey: 'gk_test_x',
    baseUrl: 'https://example.com/api/',
    fetch: fake,
    retryWaitMs: 1,
  });
  return { gulf, requests };
}

test('a lost answer is asked for again with the same key', async () => {
  const { gulf, requests } = client(
    new TypeError('fetch failed'),
    Response.json({ message: 'Out of order' }, { status: 503 }),
    Response.json({ id: 'a' }),
  );
  expect(await gulf.invoices.create({ lines: [] })).toEqual({ id: 'a' });
  expect(requests).toHaveLength(3);
  expect(requests[0]!.key).toBeTruthy();
  expect(new Set(requests.map((request) => request.key)).size).toBe(1);
  expect(requests[0]!.url).toBe('https://example.com/api/invoices');
});

test('a request without a key is never sent twice', async () => {
  const { gulf, requests } = client(new TypeError('fetch failed'));
  await expect(gulf.customers.create({ type: 'business', legalName: 'A', country: 'AE' })).rejects.toThrow(
    'does not answer',
  );
  expect(requests).toHaveLength(1);
});

test('a clear no is not repeated and keeps its reasons', async () => {
  const findings = [{ code: 'APP-LINES', level: 'error', field: 'lines', message: 'Add a line.' }];
  const { gulf, requests } = client(Response.json({ message: 'Fix these', findings }, { status: 422 }));
  const error = await gulf.invoices.issue('a').catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(GulfError);
  expect(error).toMatchObject({ status: 422, message: 'Fix these', findings });
  expect(requests).toHaveLength(1);
});

test('a webhook with another body, secret or an old time is refused', async () => {
  const body = '{"event":"invoice.accepted"}';
  const sign = (seconds: number) =>
    `t=${seconds},v1=${createHmac('sha256', 'whsec_a').update(`${seconds}.${body}`).digest('hex')}`;
  const now = Math.floor(Date.now() / 1000);
  expect(await verifyWebhook('whsec_a', body, sign(now))).toBe(true);
  expect(await verifyWebhook('whsec_b', body, sign(now))).toBe(false);
  expect(await verifyWebhook('whsec_a', `${body} `, sign(now))).toBe(false);
  expect(await verifyWebhook('whsec_a', body, sign(now - 600))).toBe(false);
  expect(await verifyWebhook('whsec_a', body, null)).toBe(false);
});
