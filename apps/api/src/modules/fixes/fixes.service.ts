import { companyInput, customerInput, invoiceInput, lineInput } from '@gulf/contracts';
import {
  canEdit,
  type Finding,
  type Fix,
  type FixChange,
  fixLabel,
  type FixTarget,
  type InvoiceModel,
  isSaudiTaxNumber,
  isUaeTaxNumber,
  suggestFix,
} from '@gulf/core';
import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { z } from 'zod';
import { AppError, conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { ChecksService } from '../invoices/checks.service.js';
import { type FullInvoice, InvoiceReader } from '../invoices/invoice-reader.js';
import { AiHelper } from './ai-helper.js';

const LINE_FIELD = /^lines\.(\d+)\.(\w+)$/;
const COLUMNS = [
  'id',
  'ruleCode',
  'source',
  'explanation',
  'target',
  'changes',
  'status',
  'createdAt',
] as const;
/** These belong together: a branch uses either its own address or the address of the company. */
const ADDRESS = ['street', 'buildingNumber', 'district', 'city', 'regionCode', 'postalCode'];

/**
 * Explains official error codes and suggests corrections. A suggestion changes nothing.
 * Only a person can approve it, and no suggestion can reach an amount: the list of fields
 * is closed, and the totals are checked again before anything is saved.
 */
@Injectable()
export class FixesService {
  constructor(
    private readonly db: Database,
    private readonly reader: InvoiceReader,
    private readonly checks: ChecksService,
    private readonly ai: AiHelper,
    private readonly audit: AuditService,
  ) {}

  /** Looks at the invoice as it is now and at the last rejection, and makes new suggestions. */
  async suggest(session: Session, invoiceId: string) {
    const full = await this.reader.load(this.db, session, invoiceId);
    if (!canEdit(full.invoice.status))
      throw conflict('Only a draft or a rejected invoice can be fixed. This one is already sent.');
    const model = this.reader.toModel(full);
    const findings = await this.openFindings(session, full);
    const known: (Fix & { code: string; source: 'library' | 'ai' })[] = [];
    const unknown: string[] = [];
    const taken = new Set<string>();
    for (const finding of findings) {
      const own = suggestFix(model, finding);
      const fix = own ?? (await this.ai.explain(model, finding));
      if (!fix) {
        unknown.push(finding.code);
        continue;
      }
      // Two codes often have the same cause. One suggestion for a field is enough.
      const changes = fix.changes.filter(
        (change) => !taken.has(`${fix.target}.${change.field}`) && this.isValid(fix.target, change),
      );
      for (const change of changes) taken.add(`${fix.target}.${change.field}`);
      known.push({ ...fix, changes, code: finding.code, source: own ? 'library' : 'ai' });
    }
    await this.db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('fixSuggestions')
        .where('invoiceId', '=', invoiceId)
        .where('status', '=', 'open')
        .execute();
      if (known.length === 0) return;
      await trx
        .insertInto('fixSuggestions')
        .values(
          known.map(({ code, source, target, explanation, changes }) => ({
            companyId: session.companyId,
            invoiceId,
            ruleCode: code,
            source,
            target,
            explanation,
            changes: JSON.stringify(changes),
          })),
        )
        .execute();
    });
    return { suggestions: await this.list(session, invoiceId), unknown, isAiOn: this.ai.isOn };
  }

  async list(session: Session, invoiceId: string) {
    await this.reader.load(this.db, session, invoiceId);
    return this.db
      .selectFrom('fixSuggestions')
      .select(COLUMNS)
      .where('invoiceId', '=', invoiceId)
      .where('status', '=', 'open')
      .orderBy('createdAt')
      .orderBy('id')
      .execute();
  }

  /** Each code once: what is wrong now, and what the authority said about the last file. */
  private async openFindings(session: Session, full: FullInvoice): Promise<Finding[]> {
    const { result } = await this.checks.check(session, full.invoice.id);
    const answer =
      full.invoice.status === 'rejected'
        ? await this.db
            .selectFrom('ruleResults')
            .select(['ruleCode as code', 'level', 'field', 'message', 'ruleVersion'])
            .where('invoiceId', '=', full.invoice.id)
            .where('source', '=', 'authority')
            .where('documentId', '=', (eb) =>
              eb
                .selectFrom('documents')
                .select('id')
                .where('invoiceId', '=', full.invoice.id)
                .orderBy('createdAt', 'desc')
                .limit(1),
            )
            .execute()
        : [];
    const all = [...result.findings, ...(answer as Finding[])].filter((one) => one.level === 'error');
    return [...new Map(all.map((one) => [one.code, { ...one, field: one.field ?? '' }])).values()];
  }

  /** The same checks as in the forms, so a suggestion can never put in a value that a person could not. */
  private isValid(target: FixTarget, { field, to }: Pick<FixChange, 'field' | 'to'>): boolean {
    if (!fixLabel(target, field)) return false;
    const line = LINE_FIELD.exec(field);
    const shape: Record<string, z.ZodType> = line
      ? lineInput.shape
      : { invoice: invoiceInput, customer: customerInput, company: companyInput }[target].shape;
    const schema = shape[line ? line[2]! : field];
    return !schema || schema.safeParse(to).data === to;
  }

  approve(session: Session, id: string) {
    return this.db.transaction().execute(async (trx) => {
      const fix = await this.take(trx, session, id);
      const full = await this.reader.load(trx, session, fix.invoiceId, { lock: true });
      if (!canEdit(full.invoice.status)) throw conflict('This invoice was already sent.');
      const changes = fix.changes as unknown as FixChange[];
      if (changes.length === 0)
        throw conflict(
          'This advice has no value to fill in. Follow it by hand, then check the invoice again.',
        );
      const target = fix.target as FixTarget;
      if (target === 'company' && session.role !== 'owner')
        throw new AppError(403, 'Only an owner can change the company. Ask an owner to approve this.');

      const model = this.reader.toModel(full);
      const next = structuredClone(model);
      for (const change of changes) {
        if (!this.isValid(target, change)) throw conflict('This suggestion is not allowed.');
        const [row, field] = this.place(next, target, change.field);
        if (((row?.[field] as string | null | undefined) || null) !== change.from)
          throw conflict('This value changed after the suggestion was made. Ask for new suggestions.');
        row![field] = change.to;
      }
      this.refuseChangedMoney(model, next);

      if (target === 'invoice') await this.changeInvoice(trx, session, full, changes);
      else if (target === 'customer') await this.changeCustomer(trx, session, full, changes);
      else await this.changeCompany(trx, session, full, changes);
      await this.decide(trx, session, fix, 'approved');
      return { ok: true as const };
    });
  }

  dismiss(session: Session, id: string) {
    return this.db.transaction().execute(async (trx) => {
      const fix = await this.take(trx, session, id);
      await this.decide(trx, session, fix, 'dismissed');
      return { ok: true as const };
    });
  }

  private async take(trx: Trx, session: Session, id: string) {
    let query = trx
      .selectFrom('fixSuggestions')
      .innerJoin('invoices', 'invoices.id', 'fixSuggestions.invoiceId')
      .selectAll('fixSuggestions')
      .where('fixSuggestions.companyId', '=', session.companyId)
      .where('fixSuggestions.id', '=', id)
      .forUpdate('fixSuggestions');
    if (session.branchId) query = query.where('invoices.branchId', '=', session.branchId);
    const fix = await query.executeTakeFirst();
    if (!fix) throw notFound('This suggestion');
    if (fix.status !== 'open') throw conflict('Someone already decided about this suggestion.');
    return fix;
  }

  private async decide(
    trx: Trx,
    session: Session,
    fix: Awaited<ReturnType<FixesService['take']>>,
    status: 'approved' | 'dismissed',
  ): Promise<void> {
    await trx
      .updateTable('fixSuggestions')
      .set({ status, decidedBy: session.userId, decidedAt: new Date() })
      .where('id', '=', fix.id)
      .execute();
    await this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action: `fix.${status}`,
      entityType: 'invoice',
      entityId: fix.invoiceId,
      after: { ruleCode: fix.ruleCode, source: fix.source, target: fix.target, changes: fix.changes },
    });
  }

  private place(
    model: InvoiceModel,
    target: FixTarget,
    field: string,
  ): [Record<string, unknown> | undefined | null, string] {
    const line = LINE_FIELD.exec(field);
    const row = line
      ? model.lines[Number(line[1])]
      : { invoice: model, customer: model.buyer, company: model.seller }[target];
    return [row as Record<string, unknown> | undefined | null, line ? line[2]! : field];
  }

  /**
   * The second lock on the door. A date can change the tax rate, so the rules for rates and
   * totals run on the changed invoice. If they find something new, nothing is saved.
   */
  private refuseChangedMoney(before: InvoiceModel, after: InvoiceModel): void {
    const money = (model: InvoiceModel) =>
      JSON.stringify([
        model.currency,
        model.exchangeRate,
        model.totals,
        model.seller.bankAccount,
        model.lines.map((line) => [
          line.quantity,
          line.unitPrice,
          line.discountAmount,
          line.taxCategory,
          line.taxRate,
          line.netAmount,
          line.taxAmount,
        ]),
        this.checks
          .runAppRules(model)
          .filter((finding) => finding.code === 'APP-RATE' || finding.code === 'APP-TOTALS'),
      ]);
    if (money(before) !== money(after))
      throw conflict('This change would touch the tax or an amount, so it must be made by hand.');
  }

  private async changeInvoice(trx: Trx, session: Session, full: FullInvoice, changes: FixChange[]) {
    const { invoice, lines } = full;
    for (const { field, to } of changes) {
      const line = LINE_FIELD.exec(field);
      if (line)
        await trx
          .updateTable('invoiceLines')
          .set({ [line[2]!]: to })
          .where('id', '=', lines[Number(line[1])]!.id)
          .execute();
    }
    const own = changes.filter(({ field }) => !LINE_FIELD.test(field));
    const after = await trx
      .updateTable('invoices')
      .set({ ...Object.fromEntries(own.map(({ field, to }) => [field, to])), updatedAt: new Date() })
      .where('id', '=', invoice.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    await this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action: 'invoice.changed',
      entityType: 'invoice',
      entityId: invoice.id,
      before: { ...invoice, ...this.values(changes, 'from') },
      after: { ...after, ...this.values(changes, 'to') },
    });
  }

  private values = (changes: FixChange[], side: 'from' | 'to') =>
    Object.fromEntries(changes.map((change) => [change.field, change[side]]));

  private refuseTaxNumber(country: string, changes: FixChange[]): void {
    const taxNumber = changes.find((change) => change.field === 'taxNumber')?.to;
    if (taxNumber && !(country === 'SA' ? isSaudiTaxNumber : isUaeTaxNumber)(taxNumber))
      throw conflict('The suggested tax number does not have the official shape.');
  }

  private async changeCustomer(trx: Trx, session: Session, full: FullInvoice, changes: FixChange[]) {
    const { customer } = full;
    if (!customer) throw conflict('This invoice has no customer any more.');
    this.refuseTaxNumber(customer.country, changes);
    const after = await trx
      .updateTable('customers')
      .set({ ...this.values(changes, 'to'), updatedAt: new Date() })
      .where('companyId', '=', session.companyId)
      .where('id', '=', customer.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    await this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action: 'customer.changed',
      entityType: 'customer',
      entityId: customer.id,
      before: customer,
      after,
    });
    await this.touch(trx, full);
  }

  /** The seller's details can come from the company or from its branch, so each goes back to its place. */
  private async changeCompany(trx: Trx, session: Session, full: FullInvoice, changes: FixChange[]) {
    const { company, branch } = full;
    this.refuseTaxNumber(company.country, changes);
    const isFromBranch = ({ field }: FixChange): boolean =>
      ADDRESS.includes(field)
        ? Boolean(branch.street)
        : field === 'registrationNumber' && Boolean(branch.registrationNumber);
    const parts = [
      { table: 'branches', row: branch, entityType: 'branch', list: changes.filter(isFromBranch) },
      {
        table: 'companies',
        row: company,
        entityType: 'company',
        list: changes.filter((change) => !isFromBranch(change)),
      },
    ] as const;
    for (const { table, row, entityType, list } of parts) {
      if (list.length === 0) continue;
      const after = await trx
        .updateTable(table)
        .set({ ...this.values(list, 'to'), updatedAt: new Date() })
        .where('id', '=', row.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: `${entityType}.changed`,
        entityType,
        entityId: row.id,
        before: row,
        after,
      });
    }
    await this.touch(trx, full);
  }

  /** Whoever is sending this invoice right now must look at it again. */
  private touch(trx: Trx, { invoice }: FullInvoice) {
    return trx
      .updateTable('invoices')
      .set({ updatedAt: sql<Date>`now()` })
      .where('id', '=', invoice.id)
      .execute();
  }
}
