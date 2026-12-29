import { createHash, X509Certificate } from 'node:crypto';

export interface CertificateInfo {
  /** The certificate body in base64, without its header and footer. */
  body: string;
  digest: string;
  issuer: string;
  serialNumber: string;
  publicKey: Uint8Array;
  signature: Uint8Array;
  expiresAt: Date;
  /** The seller this certificate was made for. */
  taxNumber?: string;
}

const strip = (pem: string): string => pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');

/** Reads the last part of the certificate, which is the issuer's signature. */
function certificateSignature(der: Buffer): Buffer {
  const read = (at: number): { start: number; end: number } => {
    const first = der[at + 1]!;
    const extra = first & 0x80 ? first & 0x7f : 0;
    const length = extra ? der.readUIntBE(at + 2, extra) : first;
    const start = at + 2 + extra;
    return { start, end: start + length };
  };
  const body = read(read(0).start);
  const algorithm = read(body.end);
  const signature = read(algorithm.end);
  return der.subarray(signature.start + 1, signature.end);
}

export function readCertificate(pem: string): CertificateInfo {
  const body = strip(pem);
  const x509 = new X509Certificate(`-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`);
  return {
    body,
    // ZATCA hashes the base64 text, then encodes the hex digest.
    digest: Buffer.from(createHash('sha256').update(body).digest('hex')).toString('base64'),
    issuer: x509.issuer.split('\n').reverse().join(', '),
    serialNumber: BigInt(`0x${x509.serialNumber}`).toString(10),
    publicKey: x509.publicKey.export({ type: 'spki', format: 'der' }),
    signature: certificateSignature(x509.raw),
    expiresAt: new Date(x509.validTo),
    taxNumber: /UID=(\d{15})/.exec(x509.subjectAltName ?? '')?.[1],
  };
}
