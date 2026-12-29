import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  buildSaudiXml,
  decodeQr,
  FIRST_HASH,
  inspectSaudiXml,
  signSaudiXml,
  verifyChain,
  type StoredDocument,
} from '../src/index.js';
import { saudiInvoice, testKey } from './fixtures.js';

const key = testKey();
const text = (bytes?: Uint8Array) => new TextDecoder().decode(bytes);

/** Makes a real chain of signed documents, as the app does. */
function chain(length: number): StoredDocument[] {
  const documents: StoredDocument[] = [];
  let previousHash = FIRST_HASH;
  for (let counter = 1; counter <= length; counter += 1) {
    const invoice = saudiInvoice({ counter, previousHash, number: `INV-${counter}` });
    const { xml, hash } = signSaudiXml(buildSaudiXml(invoice), invoice, key);
    documents.push({ id: `doc-${counter}`, counter, previousHash, hash, xml });
    previousHash = hash;
  }
  return documents;
}

test('the first hash is the hash of "0"', () => {
  const hex = createHash('sha256').update('0').digest('hex');
  expect(FIRST_HASH).toBe(Buffer.from(hex).toString('base64'));
});

describe('signing', () => {
  const invoice = saudiInvoice({ note: 'Tom & "Jerry" <test> شكرا' });
  const unsigned = buildSaudiXml(invoice);
  const signed = signSaudiXml(unsigned, invoice, key);

  test('the hash worked out from the signed file is the same', () => {
    expect(inspectSaudiXml(signed.xml)).toMatchObject({
      hash: signed.hash,
      stampedHash: signed.hash,
      signatureValid: true,
      propertiesValid: true,
      counter: 1,
      previousHash: FIRST_HASH,
    });
  });
  test('the unsigned file is already canonical, checked with another tool', () => {
    const canonical = execFileSync('xmllint', ['--c14n11', '-'], { input: unsigned });
    expect(createHash('sha256').update(canonical).digest('base64')).toBe(signed.hash);
  });
  test('the stamp is written with the same spaces that were hashed', () => {
    // One space of difference is enough for ZATCA to refuse a consumer invoice.
    const moved = signed.xml.replace('    <xades:SigningTime>', '<xades:SigningTime>');
    expect(inspectSaudiXml(moved)).toMatchObject({ propertiesValid: false, signatureValid: true });
  });
  test('the signature can be checked with the own key when the certificate holds another one', () => {
    const own = testKey();
    const file = signSaudiXml(unsigned, invoice, { ...key, privateKeyPem: own.privateKeyPem }).xml;
    const publicKey = createPublicKey(own.privateKeyPem).export({ type: 'spki', format: 'pem' }).toString();
    expect(inspectSaudiXml(file).signatureValid).toBe(false);
    expect(inspectSaudiXml(file, publicKey).signatureValid).toBe(true);
    expect(inspectSaudiXml(signed.xml, publicKey).signatureValid).toBe(false);
  });
  test('the QR code holds the seller, total and hash', () => {
    const qr = decodeQr(signed.qr);
    expect(text(qr.get(1))).toBe('Najd Software & Services');
    expect(text(qr.get(4))).toBe('230.00');
    expect(text(qr.get(6))).toBe(signed.hash);
    expect(qr.has(9)).toBe(false);
  });
  test('a consumer QR code also holds the certificate signature', () => {
    const consumer = saudiInvoice({ buyerType: 'consumer', buyer: null });
    const qr = decodeQr(signSaudiXml(buildSaudiXml(consumer), consumer, key).qr);
    expect(qr.get(9)?.length).toBeGreaterThan(60);
  });
});

describe('the chain check', () => {
  test('accepts an untouched chain', () => {
    expect(verifyChain(chain(5))).toMatchObject({ checked: 5, problems: [] });
  });
  test('finds a changed amount in an old file', () => {
    const documents = chain(5);
    documents[1]!.xml = documents[1]!.xml.replace('>230.00<', '>130.00<');
    const { problems } = verifyChain(documents);
    expect(new Set(problems.map((problem) => problem.counter))).toEqual(new Set([2]));
    expect(problems[0]!.message).toContain('changed after it was signed');
  });
  test('finds a changed file even when the saved hash is changed too', () => {
    const documents = chain(3);
    documents[1]!.xml = documents[1]!.xml.replace('>230.00<', '>130.00<');
    documents[1]!.hash = inspectSaudiXml(documents[1]!.xml).hash;
    const { problems } = verifyChain(documents);
    expect(problems.map((problem) => problem.counter)).toEqual(expect.arrayContaining([2, 3]));
  });
  test('finds a removed document', () => {
    const documents = chain(4);
    documents.splice(1, 1);
    expect(verifyChain(documents).problems.map((problem) => problem.counter)).toContain(3);
  });
});
