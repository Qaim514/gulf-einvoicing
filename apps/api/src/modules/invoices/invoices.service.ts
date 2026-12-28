import { Injectable } from '@nestjs/common';
import type { InvoiceFields, invoiceQuery } from '@gulf/contracts';
import { calculate, canEdit, type Country, LOCAL_CURRENCY, localDateTime, taxRateFor } from '@gulf/core';
import { sql } from 'kysely';
import type { z } from 'zod';
import { conflict } from '../../common/errors.js';
import { RequestKeys } from '../../common/request-keys.js';
import type { Session } from '../../common/session.js';
import { Database, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { BranchesService } from '../companies/branches.service.js';
import { InvoiceReader } from './invoice-reader.js';

@Injectable()
export class InvoicesService {
  constructor(
    private readonly db: Database,
    private readonly reader: InvoiceReader,
    private readonly branches: BranchesService,
    private readonly keys: RequestKeys,
    private readonly audit: AuditService,
  ) {}

  /** Works out the tax and totals. The numbers in a request are never trusted. */
  private work(country: Country, input: InvoiceFields, issueDate?: string | null) {
    const date = input.supplyDate ?? issueDate ?? localDateTime(country, new Date()).date;
    const lines = input.lines.map((line) => ({
      ...line,
      taxRate: taxRateFor(country, line.taxCategory, date),
    }));
    return calculate(lines, input.exchangeRate);
  }

  private fields(country: Country, input: InvoiceFields) {
    const { lines: _, branchId: __, ...fields } = input;
    return {
      ...fields,
      currency: input.currency ?? LOCAL_CURRENCY[country],
      transactionType: country === 'AE' ? (input.transactionType ?? '00000000') : null,
    };
  }

  private async saveLines(
    trx: Trx,
    companyId: string,
    invoiceId: string,
    lines: ReturnType<typeof calculate>['lines'],
  ) {
    await trx.deleteFrom('invoiceLines').where('invoiceId', '=', invoiceId).execute();
    if (lines.length === 0) return;
    await trx
      .insertInto('invoiceLines')
      .values(lines.map((line, index) => ({ ...line, companyId, invoiceId, position: index + 1 })))
      .execute();
  }

  /** Saves a draft inside a transaction that is already open. Imports use this too. */
  async insertDraft(
    trx: Trx,
    session: Session,
    input: InvoiceFields,
    credit?: { originalInvoiceId: string; creditReason: string; creditReasonCode: string | null },
  ) {
    const worked = this.work(session.country, input);
    this.refuseNegativeLines(worked.lines);
    const invoice = await trx
      .insertInto('invoices')
      .values({
        ...this.fields(session.country, input),
        ...worked.totals,
        ...credit,
        type: credit ? 'credit_note' : 'invoice',
        companyId: session.companyId,
        branchId: await this.branches.choose(trx, session, input.branchId),
        createdBy: session.userId,
      })
      .returning(['id', 'type', 'grandTotal', 'currency'])
      .executeTakeFirstOrThrow();
    await this.saveLines(trx, session.companyId, invoice.id, worked.lines);
    await this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action: credit ? 'credit_note.created' : 'invoice.created',
      entityType: 'invoice',
      entityId: invoice.id,
      after: { grandTotal: invoice.grandTotal, currency: invoice.currency, ...credit },
    });
    return invoice;
  }

  private refuseNegativeLines(lines: { netAmount: string }[]): void {
    const index = lines.findIndex((line) => line.netAmount.startsWith('-'));
    if (index >= 0) throw conflict(`Line ${index + 1}: the discount is larger than the line. Lower it.`);
  }

  create(session: Session, input: InvoiceFields, key?: string): Promise<{ id: string }> {
    return this.db.transaction().execute((trx) =>
      this.keys.once(
        trx,
        { companyId: session.companyId, action: 'invoices.create', key, content: input },
        async () => {
          const { id } = await this.insertDraft(trx, session, input);
          return { id };
        },
      ),
    );
  }

  /** A draft can change freely. A rejected invoice can be fixed, but keeps its number. */
  update(session: Session, id: string, input: InvoiceFields): Promise<{ id: string }> {
    return this.db.transaction().execute(async (trx) => {
      const { invoice, lines } = await this.reader.load(trx, session, id, { lock: true });
      if (!canEdit(invoice.status))
        throw conflict('An issued invoice cannot be changed. Make a credit note to correct it.');
      const fixed =
        invoice.type === 'credit_note'
          ? {
              customerId: invoice.customerId,
              buyerType: invoice.buyerType,
              currency: invoice.currency,
              exchangeRate: invoice.exchangeRate,
            }
          : {};
      const values = { ...input, ...fixed };
      const worked = this.work(session.country, values, invoice.issueDate);
      this.refuseNegativeLines(worked.lines);
      // The number of a rejected invoice and the original of a credit note both belong to one branch.
      const canMoveBranch = invoice.status === 'draft' && invoice.type === 'invoice';
      const branchId =
        canMoveBranch && input.branchId
          ? await this.branches.choose(trx, session, input.branchId)
          : invoice.branchId;
      await this.saveLines(trx, session.companyId, id, worked.lines);
      const after = await trx
        .updateTable('invoices')
        .set({ ...this.fields(session.country, values), ...worked.totals, branchId, updatedAt: new Date() })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'invoice.changed',
        entityType: 'invoice',
        entityId: id,
        before: { ...invoice, lines },
        after: { ...after, lines: worked.lines },
      });
      return { id };
    });
  }

  remove(session: Session, id: string): Promise<void> {
    return this.db.transaction().execute(async (trx) => {
      const { invoice, lines } = await this.reader.load(trx, session, id, { lock: true });
      if (invoice.status !== 'draft') throw conflict('Only a draft can be deleted.');
      await trx.deleteFrom('invoices').where('id', '=', id).execute();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'invoice.deleted',
        entityType: 'invoice',
        entityId: id,
        before: { ...invoice, lines },
      });
    });
  }

  async list(session: Session, query: z.output<typeof invoiceQuery>) {
    let rows = this.db
      .selectFrom('invoices')
      .leftJoin('customers', 'customers.id', 'invoices.customerId')
      .innerJoin('branches', 'branches.id', 'invoices.branchId')
      .where('invoices.companyId', '=', session.companyId);
    const branchId = session.branchId ?? query.branchId;
    if (branchId) rows = rows.where('invoices.branchId', '=', branchId);
    if (query.status) rows = rows.where('invoices.status', '=', query.status);
    if (query.type) rows = rows.where('invoices.type', '=', query.type);
    if (query.from) rows = rows.where('invoices.issueDate', '>=', query.from);
    if (query.to) rows = rows.where('invoices.issueDate', '<=', query.to);
    if (query.search) {
      const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
      rows = rows.where((eb) =>
        eb.or([eb('invoices.number', 'ilike', pattern), eb('customers.legalName', 'ilike', pattern)]),
      );
    }
    const [{ total }, items] = await Promise.all([
      rows.select((eb) => eb.fn.countAll<string>().as('total')).executeTakeFirstOrThrow(),
      rows
        .select([
          'invoices.id',
          'invoices.number',
          'invoices.type',
          'invoices.status',
          'invoices.buyerType',
          'invoices.currency',
          'invoices.grandTotal',
          'invoices.taxTotal',
          'invoices.issueDate',
          'invoices.sendDeadlineAt',
          'invoices.createdAt',
          'customers.legalName as customerName',
          'branches.name as branchName',
        ])
        .select(
          // The newest try says whether an issued invoice is waiting, on its way or silent.
          sql<
            string | null
          >`(select case when s.result = 'queued' and s.try_number > 1 then 'no_reply' else s.result::text end from submissions s join documents d on d.id = s.document_id
            where d.invoice_id = invoices.id order by d.created_at desc, s.try_number desc limit 1)`.as(
            'sending',
          ),
        )
        .orderBy('invoices.createdAt', 'desc')
        .orderBy('invoices.id', 'desc')
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize)
        .execute(),
    ]);
    return { total: Number(total), page: query.page, pageSize: query.pageSize, items };
  }
}
