import { Injectable } from '@nestjs/common';
import { type InvoiceModel, localDateTime, type Party } from '@gulf/core';
import type { Selectable } from 'kysely';
import { notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import type { Db } from '../../database/database.js';
import type { Branches, Companies, Customers, InvoiceLines, Invoices } from '../../database/types.js';

export interface FullInvoice {
  invoice: Selectable<Invoices>;
  lines: Selectable<InvoiceLines>[];
  company: Selectable<Companies>;
  branch: Selectable<Branches>;
  customer: Selectable<Customers> | null;
  original: Selectable<Invoices> | null;
}

type PartyRow = Selectable<Companies> | Selectable<Customers>;

/** Only the details that belong on an invoice. */
export function toParty(row: PartyRow): Party {
  return {
    legalName: row.legalName,
    taxNumber: row.taxNumber,
    registrationScheme: row.registrationScheme,
    registrationNumber: row.registrationNumber,
    registrationAuthority: row.registrationAuthority,
    street: row.street,
    buildingNumber: row.buildingNumber,
    district: row.district,
    city: row.city,
    regionCode: row.regionCode,
    postalCode: row.postalCode,
    country: row.country,
    ...('bankAccount' in row ? { bankAccount: row.bankAccount } : {}),
    ...('electronicAddress' in row
      ? { electronicAddressScheme: row.electronicAddressScheme, electronicAddress: row.electronicAddress }
      : {}),
  };
}

/** The company as it appears on invoices of one branch, with the branch's own address and registration. */
export function sellerOf(company: Selectable<Companies>, branch: Selectable<Branches>): Party {
  const { registrationNumber, street, buildingNumber, district, city, regionCode, postalCode } = branch;
  return {
    ...toParty(company),
    ...(registrationNumber ? { registrationNumber } : {}),
    ...(street ? { street, buildingNumber, district, city, regionCode, postalCode } : {}),
  };
}

@Injectable()
export class InvoiceReader {
  /** With lock, nobody else can change the invoice until the transaction ends. */
  async load(
    db: Db,
    owner: Pick<Session, 'companyId' | 'branchId'>,
    id: string,
    options: { lock?: boolean } = {},
  ): Promise<FullInvoice> {
    let query = db
      .selectFrom('invoices')
      .selectAll()
      .where('companyId', '=', owner.companyId)
      .where('id', '=', id);
    if (owner.branchId) query = query.where('branchId', '=', owner.branchId);
    if (options.lock) query = query.forUpdate();
    const invoice = await query.executeTakeFirst();
    if (!invoice) throw notFound('The invoice');
    const lines = await db
      .selectFrom('invoiceLines')
      .selectAll()
      .where('invoiceId', '=', id)
      .orderBy('position')
      .execute();
    const company = await db
      .selectFrom('companies')
      .selectAll()
      .where('id', '=', owner.companyId)
      .executeTakeFirstOrThrow();
    const branch = await db
      .selectFrom('branches')
      .selectAll()
      .where('id', '=', invoice.branchId)
      .executeTakeFirstOrThrow();
    const customer = invoice.customerId
      ? await db
          .selectFrom('customers')
          .selectAll()
          .where('id', '=', invoice.customerId)
          .executeTakeFirstOrThrow()
      : null;
    const original = invoice.originalInvoiceId
      ? await db
          .selectFrom('invoices')
          .selectAll()
          .where('id', '=', invoice.originalInvoiceId)
          .executeTakeFirstOrThrow()
      : null;
    return { invoice, lines, company, branch, customer, original };
  }

  /** The shape that the rules and the XML builders use. The issue time stays the same after a rejection. */
  toModel(
    { invoice, lines, company, branch, customer, original }: FullInvoice,
    now = new Date(),
  ): InvoiceModel {
    const country = company.country as InvoiceModel['country'];
    const issued = localDateTime(country, invoice.issuedAt ?? now);
    const isFixed = invoice.status === 'issued' || invoice.status === 'accepted';
    return {
      country,
      type: invoice.type,
      buyerType: invoice.buyerType,
      number: invoice.number,
      issueDate: invoice.issueDate ?? issued.date,
      issueTime: issued.time,
      supplyDate: invoice.supplyDate ?? invoice.issueDate ?? issued.date,
      dueDate: invoice.dueDate,
      currency: invoice.currency,
      exchangeRate: invoice.exchangeRate,
      paymentMeansCode: invoice.paymentMeansCode,
      note: invoice.note,
      orderReference: invoice.orderReference,
      originalNumber: original?.number,
      originalIssueDate: original?.issueDate,
      creditReasonCode: invoice.creditReasonCode,
      creditReason: invoice.creditReason,
      transactionType: invoice.transactionType,
      seller: isFixed ? (invoice.sellerSnapshot as unknown as Party) : sellerOf(company, branch),
      buyer: isFixed ? (invoice.buyerSnapshot as unknown as Party | null) : customer && toParty(customer),
      lines,
      totals: invoice,
    };
  }
}
