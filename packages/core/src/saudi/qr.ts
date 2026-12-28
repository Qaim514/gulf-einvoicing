export interface QrData {
  sellerName: string;
  taxNumber: string;
  timestamp: string;
  total: string;
  tax: string;
  hash: string;
  signature: string;
  publicKey: Buffer;
  /** Only consumer invoices carry the certificate signature. */
  certificateSignature?: Buffer;
}

/** Each value is written as tag number, length and bytes, and the whole is base64. */
export function encodeQr(data: QrData): string {
  const values = [
    data.sellerName,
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
    let bytes = Buffer.from(value as string);
    // One length byte holds at most 255, so a long name is cut between characters.
    if (index === 0) while (bytes.length > 255) bytes = Buffer.from(bytes.toString('utf8').slice(0, -1));
    if (bytes.length > 255) throw new Error(`QR value ${index + 1} is too long`);
    return [Buffer.from([index + 1, bytes.length]), bytes];
  });
  return Buffer.concat(parts).toString('base64');
}

export function decodeQr(code: string): Map<number, Buffer> {
  const bytes = Buffer.from(code, 'base64');
  const values = new Map<number, Buffer>();
  for (let at = 0; at < bytes.length;) {
    const length = bytes[at + 1]!;
    values.set(bytes[at]!, bytes.subarray(at + 2, at + 2 + length));
    at += 2 + length;
  }
  return values;
}
