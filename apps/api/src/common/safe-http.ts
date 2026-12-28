import { lookup } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/** Addresses that are not on the public internet: this computer, the local network, cloud settings. */
const inside = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  inside.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  inside.addSubnet(address, prefix, 'ipv6');

export function isInsideAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return inside.check(mapped);
  return inside.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

export class RefusedAddress extends Error {}
const REFUSED = 'This address is inside a private network. Use one that is open to the internet.';

/** Checks the address at the moment of connecting, so a name cannot point elsewhere afterwards. */
const safeLookup: LookupFunction = (host, options, done) =>
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return done(error, '', 0);
    if (addresses.length === 0 || addresses.some(({ address }) => isInsideAddress(address)))
      return done(new RefusedAddress(REFUSED), '', 0);
    if (options.all) return done(null, addresses as never);
    done(null, addresses[0]!.address, addresses[0]!.family);
  });

export interface SafeRequest {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  /** Reads at most this much of the answer. */
  maxBytes?: number;
  /** Only for development and tests, where the other side runs on this computer. */
  allowInside?: boolean;
}

/**
 * A request to an address that a user typed. It never follows a redirect and never reaches
 * the inside of our own network, so nobody can use this server to look around in there.
 */
export function safeRequest(
  address: string,
  options: SafeRequest,
): Promise<{ status: number; body: string }> {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs,
    maxBytes = 5_000_000,
    allowInside = false,
  } = options;
  return new Promise((resolve, reject) => {
    const url = new URL(address);
    if (url.protocol !== 'https:' && !(allowInside && url.protocol === 'http:'))
      return reject(new RefusedAddress('Use an address that starts with https://.'));
    // A typed IP address is never looked up, so it needs its own check.
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!allowInside && isIP(host) && isInsideAddress(host)) return reject(new RefusedAddress(REFUSED));
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(
      url,
      {
        method,
        headers: { ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) },
        ...(allowInside ? {} : { lookup: safeLookup }),
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response) => {
        const parts: Buffer[] = [];
        let size = 0;
        response.on('data', (part: Buffer) => {
          size += part.length;
          if (size > maxBytes) return response.destroy(new Error('The answer is too large.'));
          parts.push(part);
        });
        response.on('error', reject);
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, body: Buffer.concat(parts).toString() }),
        );
      },
    );
    request.on('error', (error) =>
      reject(error.name === 'TimeoutError' ? new Error(`No answer in ${timeoutMs / 1000} seconds.`) : error),
    );
    request.end(body);
  });
}
