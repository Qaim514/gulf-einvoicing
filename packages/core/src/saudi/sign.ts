import { createHash, createPublicKey, createSign, createVerify } from 'node:crypto';
import { DOMParser, type Element, type Node } from '@xmldom/xmldom';
import { C14nCanonicalization } from 'xml-crypto';
import type { InvoiceModel } from '../types.js';
import { money } from '../money.js';
import { leaf, node, XML_HEADER } from '../xml/builder.js';
import { readCertificate } from './certificate.js';
import { encodeQr } from './qr.js';
import { stampExtension } from './stamp.js';

export interface SigningKey {
  certificatePem: string;
  privateKeyPem: string;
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
export function signSaudiXml(
  unsigned: string,
  invoice: InvoiceModel,
  key: SigningKey,
  now = new Date(),
): SignedDocument {
  const certificate = readCertificate(key.certificatePem);
  const hash = createHash('sha256').update(unsigned.slice(XML_HEADER.length)).digest('base64');
  const signature = createSign('sha256')
    .update(Buffer.from(hash, 'base64'))
    .sign(key.privateKeyPem, 'base64');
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
  qr?: string;
}

/** Reads a signed file the way the tax authority does: remove, canonicalize, hash. */
export function inspectSaudiXml(xml: string): InspectedDocument {
  const document = new DOMParser().parseFromString(xml, 'text/xml');
  const invoice = document.documentElement!;
  const signature = text(invoice, 'ds:SignatureValue');
  const certificate = text(invoice, 'ds:X509Certificate');
  const stampedHash = text(invoice, 'ds:DigestValue');
  const result: Partial<InspectedDocument> = {};
  for (const child of Array.from(invoice.childNodes).filter(isElement)) {
    const id = text(child, 'cbc:ID');
    const attachment = text(child, 'cbc:EmbeddedDocumentBinaryObject');
    if (child.tagName === 'cbc:UUID') result.uuid = child.textContent ?? undefined;
    if (child.tagName === 'cbc:ID') result.number = child.textContent ?? undefined;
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
      const key = createPublicKey({
        key: readCertificate(certificate).publicKey,
        format: 'der',
        type: 'spki',
      });
      signatureValid = createVerify('sha256').update(digest).verify(key, signature, 'base64');
    } catch {
      signatureValid = false;
    }
  }
  return { ...result, hash: digest.toString('base64'), stampedHash, signatureValid };
}
