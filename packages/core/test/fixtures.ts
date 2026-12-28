import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calculate, FIRST_HASH, type InvoiceModel, type LineInput, type SigningKey } from '../src/index.js';

export const line = (change: Partial<LineInput> = {}): LineInput => ({
  kind: 'service',
  name: 'Consulting',
  description: 'Consulting by the hour',
  unitCode: 'HUR',
  quantity: '2',
  unitPrice: '100',
  discountAmount: '0',
  taxCategory: 'S',
  taxRate: '15',
  ...change,
});

const build = (base: Omit<InvoiceModel, 'lines' | 'totals'>, lines: LineInput[]): InvoiceModel => {
  const result = calculate(lines, base.exchangeRate);
  return { ...base, lines: result.lines, totals: result.totals };
};

export function saudiInvoice(change: Partial<InvoiceModel> = {}, lines = [line()]): InvoiceModel {
  return build(
    {
      country: 'SA',
      type: 'invoice',
      buyerType: 'business',
      number: 'INV-000001',
      uuid: '3cf5ee18-ee25-44ea-a444-2c37ba7f28be',
      issueDate: '2026-12-28',
      issueTime: '10:30:00',
      supplyDate: '2026-12-28',
      currency: 'SAR',
      exchangeRate: '1',
      paymentMeansCode: '10',
      seller: {
        legalName: 'Najd Software & Services',
        taxNumber: '310122393500003',
        registrationScheme: 'CRN',
        registrationNumber: '1010010000',
        street: 'Prince Sultan Street',
        buildingNumber: '2322',
        district: 'Al Murabba',
        city: 'Riyadh',
        postalCode: '23333',
        country: 'SA',
      },
      buyer: {
        legalName: 'Hijaz Trading',
        taxNumber: '399999999900003',
        street: 'Salah Al Din',
        buildingNumber: '1111',
        district: 'Al Murooj',
        city: 'Jeddah',
        postalCode: '12222',
        country: 'SA',
      },
      counter: 1,
      previousHash: FIRST_HASH,
      ...change,
    },
    lines,
  );
}

export function uaeInvoice(
  change: Partial<InvoiceModel> = {},
  lines = [line({ taxRate: '5' })],
): InvoiceModel {
  return build(
    {
      country: 'AE',
      type: 'invoice',
      buyerType: 'business',
      number: 'INV-000001',
      uuid: '3cf5ee18-ee25-44ea-a444-2c37ba7f28be',
      issueDate: '2026-12-28',
      issueTime: '10:30:00',
      supplyDate: '2026-12-28',
      dueDate: '2027-01-27',
      currency: 'AED',
      exchangeRate: '1',
      paymentMeansCode: '30',
      transactionType: '00000000',
      seller: {
        legalName: 'Creek Software LLC',
        taxNumber: '100123456700003',
        registrationScheme: 'TL',
        registrationNumber: '123456',
        registrationAuthority: 'Dubai Economy and Tourism',
        street: 'Al Khaleej Street',
        city: 'Dubai',
        regionCode: 'DXB',
        country: 'AE',
        bankAccount: 'AE070331234567890123456',
      },
      buyer: {
        legalName: 'Corniche Trading LLC',
        taxNumber: '100765432100003',
        registrationScheme: 'TL',
        registrationNumber: '654321',
        registrationAuthority: 'Abu Dhabi Department of Economic Development',
        electronicAddressScheme: '0235',
        electronicAddress: '1007654321',
        street: 'Corniche Road',
        city: 'Abu Dhabi',
        regionCode: 'AUH',
        country: 'AE',
      },
      ...change,
    },
    lines,
  );
}

/** A throwaway certificate on the curve ZATCA uses. It is not a real one. */
export function testKey(): SigningKey {
  const folder = mkdtempSync(join(tmpdir(), 'gulf-key-'));
  try {
    const key = join(folder, 'key.pem');
    const certificate = join(folder, 'cert.pem');
    execFileSync('openssl', ['ecparam', '-name', 'secp256k1', '-genkey', '-noout', '-out', key]);
    execFileSync('openssl', [
      'req',
      '-new',
      '-x509',
      '-sha256',
      '-days',
      '30',
      '-key',
      key,
      '-out',
      certificate,
      '-subj',
      '/C=SA/O=Test/CN=Test unit',
    ]);
    return {
      certificatePem: readFileSync(certificate, 'utf8'),
      privateKeyPem: readFileSync(key, 'utf8'),
    };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
