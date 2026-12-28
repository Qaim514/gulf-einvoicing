import { Injectable } from '@nestjs/common';
import { canMove } from '@gulf/core';
import { sql } from 'kysely';
import { conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { waitAfter } from '../../common/wait.js';
import { Config } from '../../config/config.js';
import { Database, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { WebhooksService } from '../developer/webhooks.service.js';
import { insertFindings } from '../invoices/checks.service.js';
import type { FinalAnswer, NoReply } from './outcome.js';
import { SendQueue } from './send-queue.js';

const OPEN = ['queued', 'sending'] as const;

/** The only place that writes the result of a try and moves the invoice with it. */
@Injectable()
export class TrackerService {
  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly queue: SendQueue,
    private readonly audit: AuditService,
    private readonly webhooks: WebhooksService,
  ) {}

  /**
   * Saves a final answer for a document. It goes to the open try, also when the
   * answer belongs to an earlier one, because every try sends the same file.
   * Returns false when the document already has its answer, so a second one changes nothing.
   */
  answer(documentId: string, answer: FinalAnswer): Promise<boolean> {
    return this.db.transaction().execute(async (trx) => {
      const document = await trx
        .selectFrom('documents')
        .selectAll()
        .where('id', '=', documentId)
        .executeTakeFirstOrThrow();
      const invoice = await trx
        .selectFrom('invoices')
        .select(['id', 'number', 'status', 'type', 'grandTotal', 'currency'])
        .where('id', '=', document.invoiceId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const submission = await trx
        .updateTable('submissions')
        .set({
          result: answer.result,
          finishedAt: new Date(),
          httpStatus: answer.httpStatus ?? null,
          replyBody: answer.reply ?? null,
        })
        .where('documentId', '=', documentId)
        .where('result', 'in', OPEN)
        .returning('id')
        .executeTakeFirst();
      if (!submission) return false;

      const status = answer.result === 'rejected' ? 'rejected' : 'accepted';
      if (!canMove(invoice.status, status))
        throw new Error(`Invoice ${invoice.id} cannot go from ${invoice.status} to ${status}`);
      await trx
        .updateTable('invoices')
        .set({ status, updatedAt: new Date() })
        .where('id', '=', invoice.id)
        .execute();
      await insertFindings(
        trx,
        { companyId: document.companyId, invoiceId: invoice.id, documentId },
        answer.findings.map((finding) => ({ ...finding, source: 'authority', ruleVersion: 'reply' })),
      );
      await this.audit.record(trx, {
        companyId: document.companyId,
        action: `invoice.${status}`,
        entityType: 'invoice',
        entityId: invoice.id,
        before: { status: invoice.status },
        after: { status },
      });
      await this.webhooks.publish(trx, document.companyId, `invoice.${status}`, {
        invoice: { ...invoice, status, uuid: document.uuid },
        problems: answer.findings.map(({ code, level, message }) => ({ code, level, message })),
      });
      if (status === 'rejected') {
        const reasons = answer.findings
          .filter((finding) => finding.level === 'error')
          .map((finding) => finding.message);
        await trx
          .insertInto('alerts')
          .values({
            companyId: document.companyId,
            invoiceId: invoice.id,
            kind: 'rejected',
            problemKey: `rejected:${documentId}`,
            message: `Invoice ${invoice.number} was rejected. ${reasons.join(' ')}`,
          })
          .onConflict((conflict) => conflict.doNothing())
          .execute();
      }
      return true;
    });
  }

  /** Closes a try without an answer and plans the next one, both or neither. */
  noReply(submissionId: string, outcome: NoReply): Promise<boolean> {
    return this.db.transaction().execute(async (trx) => {
      const last = await trx
        .updateTable('submissions')
        .set({
          result: 'no_reply',
          finishedAt: new Date(),
          httpStatus: outcome.httpStatus ?? null,
          replyBody: outcome.reply ?? null,
        })
        .where('id', '=', submissionId)
        .where('result', '=', 'sending')
        .returningAll()
        .executeTakeFirst();
      if (!last) return false;
      const wait = outcome.useChannel
        ? 0
        : waitAfter(last.tryNumber, this.config.RETRY_BASE_MS, this.config.RETRY_MAX_MS);
      await this.queueNextTry(trx, last, outcome.useChannel ?? last.channel, wait);
      return true;
    });
  }

  private async queueNextTry(
    trx: Trx,
    last: {
      companyId: string;
      documentId: string;
      unitId: string | null;
      counter: string | null;
      tryNumber: number;
    },
    channel: 'sa_clearance' | 'sa_reporting' | 'ae_provider',
    waitMs: number,
  ): Promise<void> {
    await trx
      .insertInto('submissions')
      .values({
        companyId: last.companyId,
        documentId: last.documentId,
        unitId: last.unitId,
        counter: last.counter,
        tryNumber: last.tryNumber + 1,
        channel,
        sendAfter: sql<Date>`now() + ${waitMs} * interval '1 millisecond'`,
      })
      .execute();
  }

  /** "Send again now": the same file goes again, without waiting for its turn. */
  async retryNow(session: Session, documentId: string): Promise<{ ok: true }> {
    await this.db.transaction().execute(async (trx) => {
      let query = trx
        .selectFrom('documents')
        .innerJoin('invoices', 'invoices.id', 'documents.invoiceId')
        .select(['documents.id', 'documents.invoiceId'])
        .where('documents.companyId', '=', session.companyId)
        .where('documents.id', '=', documentId);
      if (session.branchId) query = query.where('invoices.branchId', '=', session.branchId);
      const document = await query.executeTakeFirst();
      if (!document) throw notFound('The document');
      const changed = await trx
        .updateTable('submissions')
        .set({ sendAfter: sql<Date>`now()` })
        .where('documentId', '=', documentId)
        .where('result', '=', 'queued')
        .returning('tryNumber')
        .executeTakeFirst();
      if (!changed) {
        const last = await trx
          .selectFrom('submissions')
          .select('result')
          .where('documentId', '=', documentId)
          .orderBy('tryNumber', 'desc')
          .limit(1)
          .executeTakeFirst();
        if (last?.result === 'rejected')
          throw conflict(
            'This file was rejected. Fix the invoice and issue it again, so it gets a new file.',
          );
        throw conflict(
          last?.result === 'sending'
            ? 'This file is being sent right now.'
            : 'This file is already accepted.',
        );
      }
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'document.retried',
        entityType: 'invoice',
        entityId: document.invoiceId,
        after: { documentId, tryNumber: changed.tryNumber },
      });
    });
    await this.queue.wake(documentId);
    return { ok: true };
  }
}
