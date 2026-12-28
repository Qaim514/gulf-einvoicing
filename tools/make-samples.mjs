// Writes example files to samples/, for the official tools and for anyone who wants to look inside.
// The Saudi ones are signed with a throwaway certificate that is made here and not kept.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildSaudiXml,
  buildUaeXml,
  calculate,
  FIRST_HASH,
  signSaudiXml,
} from '../packages/core/dist/index.js';

const line = (taxRate) => ({
  kind: 'service',
  name: 'Consulting',
  description: 'Consulting by the hour',
  unitCode: 'HUR',
  quantity: '2.5',
  unitPrice: '350',
  discountAmount: '25',
  taxCategory: 'S',
  taxRate,
});
const base = { issueDate: '2026-12-28', issueTime: '10:30:00', supplyDate: '2026-12-28', exchangeRate: '1' };
const saudi = {
  ...base,
  country: 'SA',
  currency: 'SAR',
  paymentMeansCode: '10',
  ...calculate([line('15.00')]),
  seller: {
    legalName: 'Najd Software',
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
};
const saudiBuyer = {
  legalName: 'Hijaz Trading',
  taxNumber: '399999999900003',
  street: 'Salah Al Din',
  buildingNumber: '1111',
  district: 'Al Murooj',
  city: 'Jeddah',
  postalCode: '12222',
  country: 'SA',
};
const uae = {
  ...base,
  country: 'AE',
  buyerType: 'business',
  currency: 'AED',
  paymentMeansCode: '30',
  dueDate: '2027-01-27',
  transactionType: '00000000',
  ...calculate([line('5.00')]),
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
};
const credit = {
  type: 'credit_note',
  number: 'CN-000001',
  originalNumber: 'INV-000001',
  originalIssueDate: '2026-12-28',
  creditReason: 'Wrong price',
};

const folder = mkdtempSync(join(tmpdir(), 'samples-'));
mkdirSync('samples', { recursive: true });
try {
  const [key, certificate] = ['key.pem', 'cert.pem'].map((name) => join(folder, name));
  execFileSync('openssl', ['ecparam', '-name', 'secp256k1', '-genkey', '-noout', '-out', key]);
  execFileSync('openssl', [
    'req',
    '-new',
    '-x509',
    '-sha256',
    '-days',
    '365',
    '-key',
    key,
    '-out',
    certificate,
    '-subj',
    '/C=SA/O=Najd Software/CN=TEST ONLY',
  ]);
  const signer = {
    privateKeyPem: readFileSync(key, 'utf8'),
    certificatePem: readFileSync(certificate, 'utf8'),
  };
  let previousHash = FIRST_HASH;
  const plans = [
    [
      'saudi-business-invoice',
      { type: 'invoice', number: 'INV-000001', buyerType: 'business', buyer: saudiBuyer },
    ],
    ['saudi-business-credit-note', { ...credit, buyerType: 'business', buyer: saudiBuyer }],
    ['saudi-consumer-invoice', { type: 'invoice', number: 'INV-000002', buyerType: 'consumer', buyer: null }],
    [
      'saudi-consumer-credit-note',
      { ...credit, number: 'CN-000002', originalNumber: 'INV-000002', buyerType: 'consumer', buyer: null },
    ],
  ];
  plans.forEach(([name, change], index) => {
    const model = {
      ...saudi,
      ...change,
      uuid: `00000000-0000-4000-8000-00000000000${index + 1}`,
      counter: index + 1,
      previousHash,
    };
    const signed = signSaudiXml(buildSaudiXml(model), model, signer);
    previousHash = signed.hash;
    writeFileSync(`samples/${name}.xml`, signed.xml);
  });
  writeFileSync(
    'samples/uae-invoice.xml',
    buildUaeXml({
      ...uae,
      type: 'invoice',
      number: 'INV-000001',
      uuid: '00000000-0000-4000-8000-000000000011',
    }),
  );
  writeFileSync(
    'samples/uae-credit-note.xml',
    buildUaeXml({
      ...uae,
      ...credit,
      creditReasonCode: 'DL8.61.1.C',
      uuid: '00000000-0000-4000-8000-000000000012',
    }),
  );
} finally {
  rmSync(folder, { recursive: true });
}
console.log('Wrote 6 files to samples/.');
