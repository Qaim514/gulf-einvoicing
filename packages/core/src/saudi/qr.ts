import { fromBase64, toBase64, utf8 } from '../bytes.js';

export interface QrData {
  sellerName: string;
  taxNumber: string;
  timestamp: string;
  total: string;
  tax: string;
  hash: string;
  signature: string;
  publicKey: Uint8Array;
  /** Only consumer invoices carry the certificate signature. */
  certificateSignature?: Uint8Array;
}

const MAX = 255;
/** One length byte holds at most 255, so a long name is cut between characters. */
function cut(text: string): string {
  const letters = Array.from(text);
  while (utf8(letters.join('')).length > MAX) letters.pop();
  return letters.join('');
}

/** Each value is written as tag number, length and bytes, and the whole is base64. */
export function encodeQr(data: QrData): string {
  const values = [
    cut(data.sellerName),
    data.taxNumber,
    data.timestamp,
    data.total,
    data.tax,
    data.hash,
    data.signature,
    data.publicKey,
    data.certificateSignature,
  ];
  const parts = values.flatMap((value, index) => {
    if (value === undefined) return [];
    const bytes = typeof value === 'string' ? utf8(value) : value;
    if (bytes.length > MAX) throw new Error(`QR value ${index + 1} is too long`);
    return [index + 1, bytes.length, ...bytes];
  });
  return toBase64(Uint8Array.from(parts));
}

export function decodeQr(code: string): Map<number, Uint8Array> {
  const bytes = fromBase64(code);
  const values = new Map<number, Uint8Array>();
  for (let at = 0; at < bytes.length;) {
    const length = bytes[at + 1]!;
    values.set(bytes[at]!, bytes.subarray(at + 2, at + 2 + length));
    at += 2 + length;
  }
  return values;
}
