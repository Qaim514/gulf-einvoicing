const MAX_AGE_SECONDS = 300;

/**
 * Tells whether a webhook message really comes from the app and is not an old one.
 * Give it the raw body as it arrived, before any JSON parsing, and the x-gulf-signature header.
 * It uses Web Crypto, so it runs in Node.js, Deno, Bun and on edge servers.
 */
export async function verifyWebhook(
  secret: string,
  rawBody: string,
  signature: string | null | undefined,
  now = Date.now(),
): Promise<boolean> {
  const [, time, hex] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signature ?? '') ?? [];
  if (!time || !hex || Math.abs(now / 1000 - Number(time)) > MAX_AGE_SECONDS) return false;
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    text.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const bytes = Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  // verify() compares in constant time, so the answer time gives nothing away.
  return crypto.subtle.verify('HMAC', key, bytes, text.encode(`${time}.${rawBody}`));
}
