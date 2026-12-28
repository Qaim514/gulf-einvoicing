import type { reconciliationInput } from '@gulf/contracts';
import { type OwnEntry, readInvoiceXml, reconcile, type StatementEntry } from '@gulf/core';
import { Injectable } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import type { z } from 'zod';
import { AppError, conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { clearedXmlOf } from '../submissions/zatca.client.js';
import { ProviderStatementClient } from './provider-statement.client.js';

type Period = z.output<typeof reconciliationInput>;
type Source = 'provider' | 'replies' | 'file';

/** Everything is compared in memory, so one run has a limit. */
const MOST_INVOICES = 200_000;
const PAGE = 1_000;
const DECIMAL = /^\d{1,14}(\.\d{1,6})?$/;

/**
 * Compares our invoices with what the other side has. The UAE provider gives a list.
 * ZATCA gives none, so there the saved replies and the files they belong to are used.
 */
@Injectable()
export class ReconciliationsService {
  constructor(
    private readonly db: Database,
    private readonly provider: ProviderStatementClient,
    private readonly audit: AuditService,
  ) {}

  async run(session: Session, period: Period) {
    if (session.country === 'SA')
      return this.compare(session, period, 'replies', await this.acceptedFiles(session, period));
    const company = await this.db
      .selectFrom('companies')
      .select('taxNumber')
      .where('id', '=', session.companyId)
      .executeTakeFirstOrThrow();
    const startedAt = new Date();
    const theirs = await this.provider.read(company.taxNumber!, period.from, period.to);
    return this.compare(session, period, 'provider', theirs, startedAt);
  }

  /** A list from a file, for example from the provider's website or from accounting software. */
  async runFile(session: Session, period: Period, csv: string) {
    return this.compare(session, period, 'file', this.readFile(csv));
  }

  private readFile(csv: string): StatementEntry[] {
    let rows: Record<string, string>[];
    try {
      rows = parse(csv, {
        bom: true,
        columns: (names: string[]) => names.map((name) => name.trim().toLowerCase()),
        skip_empty_lines: true,
        trim: true,
      });
    } catch (error) {
      throw new AppError(400, `This file cannot be read as CSV. ${(error as Error).message}`);
    }
    if (rows.length === 0) throw new AppError(400, 'This file has no rows.');
    for (const column of ['number', 'total'])
      if (!(column in rows[0]!))
        throw new AppError(400, `This file needs a column with the name "${column}".`);
    return rows.map((row, index) => {
      const at = `Row ${index + 2}`;
      if (!row['number']) throw new AppError(400, `${at} has no invoice number.`);
      for (const column of ['total', 'tax'])
        if (row[column] && !DECIMAL.test(row[column]))
          throw new AppError(400, `${at}: "${row[column]}" is not an amount. Write it like 1050.00.`);
      if (!row['total']) throw new AppError(400, `${at} has no total.`);
      return {
        number: row['number'],
        total: row['total'],
        tax: row['tax'] || null,
        uuid: row['uuid']?.toLowerCase() || null,
        date: row['date'] || null,
        currency: row['currency']?.toUpperCase() || null,
      };
    });
  }

  /** Reads the accepted Saudi files again. A cleared file is the one that ZATCA sent back. */
  private async acceptedFiles(session: Session, { from, to }: Period): Promise<StatementEntry[]> {
    const entries: StatementEntry[] = [];
    let last = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows = await this.db
        .selectFrom('submissions')
        .innerJoin('documents', 'documents.id', 'submissions.documentId')
        .innerJoin('invoices', 'invoices.id', 'documents.invoiceId')
        .select(['submissions.id', 'submissions.replyBody', 'documents.uuid', 'documents.xml'])
        .where('invoices.companyId', '=', session.companyId)
        .where('invoices.issueDate', '>=', from)
        .where('invoices.issueDate', '<=', to)
        .where('submissions.result', 'in', ['accepted', 'accepted_with_warnings'])
        .where('submissions.id', '>', last)
        .orderBy('submissions.id')
        .limit(PAGE)
        .execute();
      for (const row of rows) {
        const file = readInvoiceXml((clearedXmlOf(row.replyBody) ?? row.xml).toString());
        entries.push({
          number: file.number,
          uuid: row.uuid,
          date: file.issueDate,
          currency: file.currency,
          tax: file.tax,
          total: file.total,
        });
      }
      if (rows.length < PAGE) return entries;
      last = rows.at(-1)!.id;
    }
  }

  private async own(session: Session, { from, to }: Period): Promise<(OwnEntry & { updatedAt: Date })[]> {
    const rows = await this.db
      .selectFrom('invoices')
      .innerJoinLateral(
        (eb) =>
          eb
            .selectFrom('documents')
            .select('uuid')
            .whereRef('documents.invoiceId', '=', 'invoices.id')
            .orderBy('createdAt', 'desc')
            .limit(1)
            .as('latest'),
        (join) => join.onTrue(),
      )
      .select([
        'invoices.id as invoiceId',
        'invoices.number',
        'invoices.status',
        'invoices.issueDate as date',
        'invoices.currency',
        'invoices.taxTotal as tax',
        'invoices.grandTotal as total',
        'invoices.updatedAt',
        'latest.uuid',
      ])
      .where('invoices.companyId', '=', session.companyId)
      .where('invoices.issueDate', '>=', from)
      .where('invoices.issueDate', '<=', to)
      .limit(MOST_INVOICES + 1)
      .execute();
    if (rows.length > MOST_INVOICES)
      throw conflict(
        `There are more than ${MOST_INVOICES.toLocaleString('en')} invoices in these days. Choose fewer days.`,
      );
    return rows as (OwnEntry & { updatedAt: Date })[];
  }

  private async compare(
    session: Session,
    period: Period,
    source: Source,
    theirs: StatementEntry[],
    startedAt = new Date(),
  ) {
    const ours = await this.own(session, period);
    const result = reconcile(ours, theirs);
    // An answer that arrived while the list was being read is on one side only for a moment.
    const moving = new Set(ours.filter((one) => one.updatedAt >= startedAt).map((one) => one.invoiceId));
    const { matching } = result;
    const differences = result.differences.filter((one) => !one.invoiceId || !moving.has(one.invoiceId));
    const id = await this.db.transaction().execute(async (trx) => {
      const run = await trx
        .insertInto('reconciliations')
        .values({
          companyId: session.companyId,
          fromDate: period.from,
          toDate: period.to,
          source,
          ours: ours.length,
          theirs: theirs.length,
          matching,
          createdBy: session.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      for (let start = 0; start < differences.length; start += PAGE)
        await trx
          .insertInto('reconciliationDifferences')
          .values(
            differences
              .slice(start, start + PAGE)
              .map((one) => ({ ...one, companyId: session.companyId, reconciliationId: run.id })),
          )
          .execute();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'invoices.compared',
        entityType: 'reconciliation',
        entityId: run.id,
        after: { ...period, source, matching, differences: differences.length },
      });
      return run.id;
    });
    return this.get(session, id);
  }

  list(session: Session) {
    return this.db
      .selectFrom('reconciliations')
      .leftJoin('users', 'users.id', 'reconciliations.createdBy')
      .selectAll('reconciliations')
      .select('users.fullName as person')
      .select((eb) =>
        eb
          .selectFrom('reconciliationDifferences')
          .select((count) => count.fn.countAll<string>().as('count'))
          .whereRef('reconciliationId', '=', 'reconciliations.id')
          .as('differences'),
      )
      .where('reconciliations.companyId', '=', session.companyId)
      .orderBy('reconciliations.createdAt', 'desc')
      .limit(50)
      .execute();
  }

  async get(session: Session, id: string) {
    const run = await this.db
      .selectFrom('reconciliations')
      .selectAll()
      .where('companyId', '=', session.companyId)
      .where('id', '=', id)
      .executeTakeFirst();
    if (!run) throw notFound('This comparison');
    const differences = await this.db
      .selectFrom('reconciliationDifferences')
      .select(['id', 'kind', 'invoiceId', 'number', 'field', 'ours', 'theirs'])
      .where('reconciliationId', '=', id)
      .orderBy('id')
      .limit(1_000)
      .execute();
    return { ...run, differences };
  }
}
