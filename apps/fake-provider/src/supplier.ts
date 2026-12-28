import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  addDays,
  buildSaudiXml,
  buildUaeXml,
  calculate,
  dec,
  FIRST_HASH,
  type InvoiceModel,
  LOCAL_CURRENCY,
  localDateTime,
  type Party,
  signSaudiXml,
  type SigningKey,
  taxRateFor,
} from '@gulf/core';
import { z } from 'zod';

const run = promisify(execFile);
const party = z.object({
  legalName: z.string(),
  taxNumber: z.string().nullish(),
  registrationScheme: z.string().nullish(),
  registrationNumber: z.string().nullish(),
  registrationAuthority: z.string().nullish(),
  street: z.string().nullish(),
  buildingNumber: z.string().nullish(),
  district: z.string().nullish(),
  city: z.string().nullish(),
  regionCode: z.string().nullish(),
  postalCode: z.string().nullish(),
});
export const supplierRequest = z.object({
  country: z.enum(['SA', 'AE']),
  /** What is wrong with the invoice. "again" sends the last one again with a new file ID. */
  kind: z.enum(['matching', 'price', 'quantity', 'bank', 'tax', 'again']),
  buyer: party,
  seller: z.object({
    legalName: z.string(),
    taxNumber: z.string().nullish(),
    bankAccount: z.string().nullish(),
  }),
  order: z.object({
    number: z.string(),
    lines: z.array(z.object({ name: z.string(), quantity: z.string(), unitPrice: z.string() })).min(1),
  }),
});
type SupplierRequest = z.output<typeof supplierRequest>;

/** An IBAN with the right check digits, but with an invented account. */
export function makeIban(country: 'SA' | 'AE', account: number): string {
  const body =
    country === 'SA' ? `80${String(account).padStart(18, '0')}` : `033${String(account).padStart(16, '0')}`;
  const letters = [...country].map((letter) => letter.charCodeAt(0) - 55).join('');
  const check = 98n - (BigInt(`${body}${letters}00`) % 97n);
  return `${country}${String(check).padStart(2, '0')}${body}`;
}

/** Plays a supplier that sends invoices to the company, right ones and wrong ones. */
export class FakeSupplier {
  private count = 0;
  private last: InvoiceModel | null = null;
  private key: Promise<SigningKey> | null = null;

  async makeInvoice(request: SupplierRequest): Promise<{ number: string; xml: string }> {
    const isAgain = request.kind === 'again' && this.last?.seller.taxNumber === request.seller.taxNumber;
    const model = isAgain ? { ...this.last!, uuid: randomUUID() } : this.model(request);
    this.last = model;
    if (model.country === 'AE') return { number: model.number!, xml: buildUaeXml(model) };
    this.key ??= this.makeKey();
    return { number: model.number!, xml: signSaudiXml(buildSaudiXml(model), model, await this.key).xml };
  }

  private model({ country, kind, buyer, seller, order }: SupplierRequest): InvoiceModel {
    const now = localDateTime(country, new Date());
    this.count += 1;
    const lines = order.lines.map((line, index) => ({
      ...line,
      kind: 'service' as const,
      description: line.name,
      unitCode: 'H87',
      quantity: kind === 'quantity' && index === 0 ? dec(line.quantity).times(2).toFixed() : line.quantity,
      unitPrice:
        kind === 'price' && index === 0 ? dec(line.unitPrice).times('1.1').toFixed() : line.unitPrice,
      discountAmount: '0',
      taxCategory: 'S' as const,
      taxRate: kind === 'tax' ? (country === 'SA' ? '5.00' : '15.00') : taxRateFor(country, 'S', now.date),
    }));
    const usual = seller.bankAccount || makeIban(country, 1_000_001);
    const address: Omit<Party, 'legalName'> =
      country === 'SA'
        ? {
            registrationScheme: 'CRN',
            registrationNumber: '4030099999',
            street: 'Harbour Road',
            buildingNumber: '4411',
            district: 'Al Balad',
            city: 'Jeddah',
            postalCode: '22236',
            country,
          }
        : {
            registrationScheme: 'TL',
            registrationNumber: '987654',
            registrationAuthority: 'Sharjah Economic Development Department',
            street: 'Industrial Street 4',
            city: 'Sharjah',
            regionCode: 'SHJ',
            country,
          };
    return {
      country,
      type: 'invoice',
      buyerType: 'business',
      number: `S-${String(Date.now()).slice(-6)}${this.count}`,
      uuid: randomUUID(),
      issueDate: now.date,
      issueTime: now.time,
      supplyDate: now.date,
      dueDate: addDays(now.date, 30),
      currency: LOCAL_CURRENCY[country],
      exchangeRate: '1',
      paymentMeansCode: '30',
      transactionType: country === 'AE' ? '00000000' : null,
      orderReference: order.number,
      seller: {
        ...address,
        legalName: seller.legalName,
        taxNumber: seller.taxNumber,
        bankAccount: kind === 'bank' ? makeIban(country, 9_000_000 + this.count) : usual,
      },
      buyer: {
        ...buyer,
        country,
        ...(country === 'AE' && {
          electronicAddressScheme: '0235',
          electronicAddress: buyer.taxNumber?.slice(0, 10),
        }),
      },
      ...calculate(lines),
      counter: this.count,
      previousHash: FIRST_HASH,
    };
  }

  /** A throwaway key and certificate on ZATCA's curve. */
  private async makeKey(): Promise<SigningKey> {
    const folder = await mkdtemp(join(tmpdir(), 'fake-supplier-'));
    try {
      const key = join(folder, 'key.pem');
      await run('openssl', ['ecparam', '-name', 'secp256k1', '-genkey', '-noout', '-out', key]);
      const subject = ['-subj', '/C=SA/O=Fake supplier/CN=TEST ONLY', '-days', '30'];
      const { stdout } = await run('openssl', ['req', '-new', '-x509', '-sha256', '-key', key, ...subject]);
      return { privateKeyPem: await readFile(key, 'utf8'), certificatePem: stdout };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}
