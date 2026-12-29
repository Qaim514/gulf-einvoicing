import { hash256, toBase64 } from '../bytes.js';
import { money } from '../money.js';
import type { InvoiceModel } from '../types.js';
import { leaf, node, XML_HEADER } from '../xml/builder.js';
import type { CertificateInfo } from './certificate.js';
import { encodeQr } from './qr.js';
import { stampExtension } from './stamp.js';

/** A certificate together with its key. The server and a shop computer each bring their own. */
export interface Signer {
  certificate: Omit<CertificateInfo, 'expiresAt' | 'taxNumber'>;
  /** An ECDSA signature over the SHA-256 of these bytes, on the curve secp256k1, in DER form. */
  sign: (bytes: Uint8Array) => Uint8Array;
}
export interface SignedDocument {
  xml: string;
  hash: string;
  qr: string;
}

/**
 * Signs a file from buildSaudiXml. The hash covers the unsigned file without its
 * first line. Signing only inserts whole elements that the hash rule skips.
 */
export function sealSaudiXml(
  unsigned: string,
  invoice: InvoiceModel,
  { certificate, sign }: Signer,
  now = new Date(),
): SignedDocument {
  const digest = hash256(unsigned.slice(XML_HEADER.length));
  const hash = toBase64(digest);
  const signature = toBase64(sign(digest));
  const qr = encodeQr({
    sellerName: invoice.seller.legalName,
    taxNumber: invoice.seller.taxNumber ?? '',
    timestamp: `${invoice.issueDate}T${invoice.issueTime}`,
    total: money(invoice.totals.grandTotal),
    tax: money(invoice.totals.taxTotal),
    hash,
    signature,
    publicKey: certificate.publicKey,
    certificateSignature: invoice.buyerType === 'consumer' ? certificate.signature : undefined,
  });
  const stamp = stampExtension({
    hash,
    signature,
    certificate,
    signingTime: `${now.toISOString().slice(0, 19)}Z`,
  });
  const references =
    node(
      'cac:AdditionalDocumentReference',
      leaf('cbc:ID', 'QR'),
      node('cac:Attachment', leaf('cbc:EmbeddedDocumentBinaryObject', qr, { mimeCode: 'text/plain' })),
    ) +
    node(
      'cac:Signature',
      leaf('cbc:ID', 'urn:oasis:names:specification:ubl:signature:Invoice'),
      leaf('cbc:SignatureMethod', 'urn:oasis:names:specification:ubl:dsig:enveloped:xades'),
    );
  const start = unsigned.indexOf('>', unsigned.indexOf('<Invoice')) + 1;
  const parties = unsigned.indexOf('<cac:AccountingSupplierParty>');
  const xml =
    unsigned.slice(0, start) + stamp + unsigned.slice(start, parties) + references + unsigned.slice(parties);
  return { xml, hash, qr };
}
