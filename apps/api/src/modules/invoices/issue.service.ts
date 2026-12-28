import { Injectable } from '@nestjs/common';
import {
  canMove,
  dec,
  type Finding,
  hasErrors,
  type InvoiceModel,
  localDateTime,
  sendDeadline,
  sum,
} from '@gulf/core';
import type { Selectable } from 'kysely';
import { AppError, conflict, notFound } from '../../common/errors.js';
import { RequestKeys } from '../../common/request-keys.js';
import type { Session } from '../../common/session.js';
import { Database, type Trx } from '../../database/database.js';
import type { Invoices, SendChannel } from '../../database/types.js';
import { AuditService } from '../audit/audit.service.js';
import { DocumentBuilder } from '../documents/document-builder.js';
import { WebhooksService } from '../developer/webhooks.service.js';
import { SendQueue } from '../submissions/send-queue.js';
import { UnitsService } from '../units/units.service.js';
import { ChecksService } from './checks.service.js';
import { InvoiceReader } from './invoice-reader.js';

export interface IssueAnswer {
  id: string;
  number: string;
  status: 'issued';
  documentId: string;
  uuid: string;
  counter: number | null;
}

export interface ManyAnswer {
  id: string;
  number: string | null;
  /** Why this invoice was not issued. */
  message: string | null;
}

/** One place decides how each document travels. */
const channelFor = (invoice: InvoiceModel): SendChannel =>
  invoice.country === 'AE'
    ? 'ae_provider'
    : invoice.buyerType === 'business'
      ? 'sa_clearance'
      : 'sa_reporting';

/**
 * Issues an invoice: number, official file, chain and first sending job, all in one
 * transaction. Either all of it exists or none of it.
 *
 * Rows are always locked in the same order, so two requests can never block each other:
 * invoice, original invoice, number series, unit.
 */
@Injectable()
export class IssueService {
  /** The same request arriving many times at once is worked out once. The database covers other servers. */
  private readonly running = new Map<string, Promise<IssueAnswer>>();

  constructor(
    private readonly db: Database,
    private readonly keys: RequestKeys,
    private readonly reader: InvoiceReader,
    private readonly checks: ChecksService,
    private readonly builder: DocumentBuilder,
    private readonly units: UnitsService,
    private readonly queue: SendQueue,
    private readonly audit: AuditService,
    private readonly webhooks: WebhooksService,
  ) {}

  issue(session: Session, id: string, key: string | undefined): Promise<IssueAnswer> {
    if (!key)
      throw new AppError(400, 'Send an Idempotency-Key header, so a repeated request cannot issue twice.');
    const name = `${session.companyId} ${id} ${key}`;
    const current = this.running.get(name);
    if (current) return current;
    const job = this.run(session, id, key).finally(() => this.running.delete(name));
    this.running.set(name, job);
    return job;
  }

  /** Issues many drafts. One bad invoice does not stop the others, and a repeated request changes nothing. */
  async issueMany(session: Session, ids: string[], key: string | undefined): Promise<ManyAnswer[]> {
    const waiting = [...new Set(ids)];
    const answers = new Map<string, ManyAnswer>();
    const work = async (): Promise<void> => {
      for (let id = waiting.shift(); id; id = waiting.shift())
        try {
          const { number } = await this.issue(session, id, key && `${key} ${id}`);
          answers.set(id, { id, number, message: null });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          const { message, findings } = error.getResponse() as { message: string; findings?: Finding[] };
          const mistakes = findings?.filter((one) => one.level === 'error').map((one) => one.message);
          answers.set(id, { id, number: null, message: mistakes?.join(' ') ?? message });
        }
    };
    await Promise.all(Array.from({ length: 8 }, work));
    return [...new Set(ids)].map((id) => answers.get(id)!);
  }

  private async run(session: Session, id: string, key: string): Promise<IssueAnswer> {
    const request = { companyId: session.companyId, action: 'invoices.issue', key, content: { id } };
    let query = this.db
      .selectFrom('invoices')
      .select(['status', 'updatedAt'])
      .where('companyId', '=', session.companyId)
      .where('id', '=', id);
    if (session.branchId) query = query.where('branchId', '=', session.branchId);
    const invoice = await query.executeTakeFirst();
    if (!invoice) throw notFound('The invoice');
    // The official files take a moment, so they run before any row is locked.
    if (canMove(invoice.status, 'issued')) {
      const { result } = await this.checks.check(session, id);
      if (!result.ok)
        throw new AppError(422, 'Fix these mistakes before you send the invoice.', {
          findings: result.findings,
        });
    }
    const answer = await this.db
      .transaction()
      .execute((trx) =>
        this.keys.once(trx, request, () => this.issueInside(trx, session, id, invoice.updatedAt)),
      );
    await this.queue.wake(answer.documentId);
    return answer;
  }

  private async issueInside(
    trx: Trx,
    session: Session,
    id: string,
    checkedVersion: Date,
  ): Promise<IssueAnswer> {
    const full = await this.reader.load(trx, session, id, { lock: true });
    const { invoice, original } = full;
    if (!canMove(invoice.status, 'issued')) throw conflict('This invoice is already issued.');
    if (invoice.updatedAt.getTime() !== checkedVersion.getTime())
      throw conflict('Someone changed this invoice a moment ago. Look at it again, then send it.');
    if (original) await this.refuseTooMuchCredit(trx, invoice, original);

    // The company or customer may have changed since the check, so our own rules run once more.
    const issuedAt = invoice.issuedAt ?? new Date();
    const draft = this.reader.toModel(full, issuedAt);
    const findings = this.checks.runAppRules(draft);
    if (hasErrors(findings))
      throw new AppError(422, 'Fix these mistakes before you send the invoice.', { findings });

    const number = invoice.number ?? (await this.takeNumber(trx, invoice.branchId, invoice.type));
    const model: InvoiceModel = { ...draft, number };
    const unit = model.country === 'SA' ? await this.units.pick(trx, invoice.branchId, { lock: true }) : null;
    const built = await this.builder.build(model, unit);
    // The supply date of a credit note is the old one, so its own time starts on the issue date.
    const supplyDate = model.type === 'credit_note' ? model.issueDate : (model.supplyDate ?? model.issueDate);
    const deadline = sendDeadline({ ...model, supplyDate }, issuedAt);

    await trx
      .updateTable('invoices')
      .set({
        status: 'issued',
        number,
        issuedAt,
        issueDate: localDateTime(model.country, issuedAt).date,
        supplyDate: model.supplyDate,
        sellerSnapshot: JSON.stringify(model.seller),
        buyerSnapshot: model.buyer ? JSON.stringify(model.buyer) : null,
        sendDeadlineAt: invoice.sendDeadlineAt ?? deadline,
        updatedAt: new Date(),
      })
      .where('id', '=', id)
      .execute();
    const document = await trx
      .insertInto('documents')
      .values({ ...built, companyId: session.companyId, invoiceId: id })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (unit)
      await trx
        .updateTable('units')
        .set({ lastCounter: built.counter!, lastHash: built.hash! })
        .where('id', '=', unit.id)
        .execute();
    await trx
      .insertInto('submissions')
      .values({
        companyId: session.companyId,
        documentId: document.id,
        unitId: built.unitId,
        counter: built.counter,
        tryNumber: 1,
        channel: channelFor(model),
      })
      .execute();
    await this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action: 'invoice.issued',
      entityType: 'invoice',
      entityId: id,
      before: { status: invoice.status },
      after: { status: 'issued', number, uuid: built.uuid, counter: built.counter },
    });
    await this.webhooks.publish(trx, session.companyId, 'invoice.issued', {
      invoice: {
        id,
        number,
        status: 'issued',
        type: invoice.type,
        grandTotal: invoice.grandTotal,
        currency: invoice.currency,
        uuid: built.uuid,
      },
      problems: [],
    });
    return {
      id,
      number,
      status: 'issued',
      documentId: document.id,
      uuid: built.uuid,
      counter: built.counter,
    };
  }

  /** The row lock makes the next request wait. If this one fails, the number is given back. */
  private async takeNumber(trx: Trx, branchId: string, type: 'invoice' | 'credit_note'): Promise<string> {
    const series = await trx
      .updateTable('numberSeries')
      .set((eb) => ({ nextNumber: eb('nextNumber', '+', '1') }))
      .where('branchId', '=', branchId)
      .where('invoiceType', '=', type)
      .returning(['prefix', 'nextNumber'])
      .executeTakeFirstOrThrow();
    return series.prefix + String(BigInt(series.nextNumber) - 1n).padStart(6, '0');
  }

  /** All credit notes together cannot be larger than the invoice they correct. */
  private async refuseTooMuchCredit(
    trx: Trx,
    note: Selectable<Invoices>,
    original: Selectable<Invoices>,
  ): Promise<void> {
    await trx.selectFrom('invoices').select('id').where('id', '=', original.id).forNoKeyUpdate().execute();
    const others = await trx
      .selectFrom('invoices')
      .select('grandTotal')
      .where('originalInvoiceId', '=', original.id)
      .where('id', '!=', note.id)
      .where('status', 'in', ['issued', 'accepted'])
      .execute();
    const left = dec(original.grandTotal).minus(sum(others.map((other) => other.grandTotal)));
    if (dec(note.grandTotal).greaterThan(left))
      throw conflict(
        `This credit note is ${note.grandTotal} ${note.currency}, but only ${left.toFixed(2)} ${note.currency} of invoice ${original.number} is left to correct.`,
      );
  }
}
