import { createHash, createPublicKey, createSign, createVerify } from 'node:crypto';
import { DOMParser, type Element, type Node } from '@xmldom/xmldom';
import { C14nCanonicalization } from 'xml-crypto';
import type { InvoiceModel } from '../types.js';
import { readCertificate } from './certificate.js';
import { sealSaudiXml, type SignedDocument, type Signer } from './seal.js';
import { propertiesDigestOf } from './stamp.js';

export interface SigningKey {
  certificatePem: string;
  privateKeyPem: string;
}
export const signerFrom = (key: SigningKey): Signer => ({
  certificate: readCertificate(key.certificatePem),
  sign: (bytes) => createSign('sha256').update(bytes).sign(key.privateKeyPem),
});
export const signSaudiXml = (
  unsigned: string,
  invoice: InvoiceModel,
  key: SigningKey,
  now?: Date,
): SignedDocument => sealSaudiXml(unsigned, invoice, signerFrom(key), now);

const isElement = (item: Node): item is Element => item.nodeType === 1;
const text = (parent: Element, tag: string): string | undefined =>
  parent.getElementsByTagName(tag)[0]?.textContent?.trim();

/** What a stored file says about itself, worked out again from its bytes. */
export interface InspectedDocument {
  uuid?: string;
  number?: string;
  counter?: number;
  previousHash?: string;
  /** The hash worked out from the content. */
  hash: string;
  /** The hash written inside the stamp. */
  stampedHash?: string;
  signatureValid: boolean;
  /** The time and certificate in the stamp fit the hash that stands next to them. */
  propertiesValid: boolean;
  /** The certificate inside the stamp, in base64. */
  certificate?: string;
  /** A simplified invoice, for a buyer without a tax number. */
  isConsumer?: boolean;
  qr?: string;
}

/**
 * Reads a signed file the way the tax authority does: remove, canonicalize, hash.
 * The signature is checked with the certificate in the file, or with `publicKeyPem` when given.
 */
export function inspectSaudiXml(xml: string, publicKeyPem?: string): InspectedDocument {
  const document = new DOMParser().parseFromString(xml, 'text/xml');
  const invoice = document.documentElement!;
  const signature = text(invoice, 'ds:SignatureValue');
  const certificate = text(invoice, 'ds:X509Certificate');
  const [stampedHash, stampedProperties] = Array.from(invoice.getElementsByTagName('ds:DigestValue')).map(
    (item) => item.textContent?.trim(),
  );
  const result: Partial<InspectedDocument> = { certificate };
  for (const child of Array.from(invoice.childNodes).filter(isElement)) {
    const id = text(child, 'cbc:ID');
    const attachment = text(child, 'cbc:EmbeddedDocumentBinaryObject');
    if (child.tagName === 'cbc:UUID') result.uuid = child.textContent ?? undefined;
    if (child.tagName === 'cbc:ID') result.number = child.textContent ?? undefined;
    if (child.tagName === 'cbc:InvoiceTypeCode')
      result.isConsumer = child.getAttribute('name')?.startsWith('02') ?? false;
    if (child.tagName === 'cac:AdditionalDocumentReference') {
      if (id === 'ICV') result.counter = Number(text(child, 'cbc:UUID'));
      if (id === 'PIH') result.previousHash = attachment;
      if (id === 'QR') result.qr = attachment;
    }
    const isSkipped =
      child.tagName === 'ext:UBLExtensions' ||
      child.tagName === 'cac:Signature' ||
      (child.tagName === 'cac:AdditionalDocumentReference' && id === 'QR');
    if (isSkipped) invoice.removeChild(child);
  }
  const canonical = new C14nCanonicalization().process(invoice as never, {}).toString();
  const digest = createHash('sha256').update(canonical).digest();
  let signatureValid = false;
  if (signature && certificate) {
    try {
      const key = createPublicKey(
        publicKeyPem ?? {
          key: Buffer.from(readCertificate(certificate).publicKey),
          format: 'der',
          type: 'spki',
        },
      );
      signatureValid = createVerify('sha256').update(digest).verify(key, signature, 'base64');
    } catch {
      signatureValid = false;
    }
  }
  return {
    ...result,
    hash: digest.toString('base64'),
    stampedHash,
    signatureValid,
    propertiesValid: stampedProperties !== undefined && stampedProperties === propertiesDigestOf(xml),
  };
}
