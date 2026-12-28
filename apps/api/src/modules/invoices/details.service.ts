import { Injectable } from '@nestjs/common';
import type { Session } from '../../common/session.js';
import { Database } from '../../database/database.js';
import { InvoiceReader } from './invoice-reader.js';

export interface TimelineEvent {
  at: Date;
  kind: 'person' | 'sent' | 'good' | 'bad' | 'waiting';
  title: string;
  detail: string | null;
  person: string | null;
}

const ACTIONS: Record<string, { title: string; kind: TimelineEvent['kind'] }> = {
  'invoice.created': { title: 'Draft saved', kind: 'person' },
  'credit_note.created': { title: 'Credit note started', kind: 'person' },
  'invoice.changed': { title: 'Invoice changed', kind: 'person' },
  'invoice.issued': { title: 'Issued and queued', kind: 'person' },
  'fix.approved': { title: 'Suggestion approved', kind: 'person' },
  'fix.dismissed': { title: 'Suggestion dismissed', kind: 'person' },
  'document.retried': { title: 'Asked to send again now', kind: 'person' },
  'invoice.accepted': { title: 'Accepted', kind: 'good' },
  'invoice.rejected': { title: 'Rejected', kind: 'bad' },
};
const RECEIVER = {
  sa_clearance: 'ZATCA clearance',
  sa_reporting: 'ZATCA reporting',
  ae_provider: 'the UAE provider',
};

@Injectable()
export class DetailsService {
  constructor(
    private readonly db: Database,
    private readonly reader: InvoiceReader,
  ) {}

  /** Everything the details page shows, with one timeline that explains what happened. */
  async get(session: Session, id: string) {
    const full = await this.reader.load(this.db, session, id);
    const [documents, submissions, findings, history, creditNotes] = await Promise.all([
      this.db
        .selectFrom('documents')
        .select(['id', 'uuid', 'format', 'counter', 'previousHash', 'hash', 'createdAt'])
        .where('invoiceId', '=', id)
        .orderBy('createdAt')
        .execute(),
      this.db
        .selectFrom('submissions')
        .innerJoin('documents', 'documents.id', 'submissions.documentId')
        .select([
          'submissions.id',
          'submissions.documentId',
          'submissions.tryNumber',
          'submissions.channel',
          'submissions.result',
          'submissions.sendAfter',
          'submissions.sentAt',
          'submissions.finishedAt',
          'submissions.httpStatus',
          'submissions.replyBody',
        ])
        .where('documents.invoiceId', '=', id)
        .orderBy('submissions.createdAt')
        .execute(),
      this.db
        .selectFrom('ruleResults')
        .select([
          'id',
          'documentId',
          'source',
          'ruleVersion',
          'ruleCode',
          'level',
          'field',
          'message',
          'checkedAt',
        ])
        .where('invoiceId', '=', id)
        .orderBy('checkedAt', 'desc')
        .execute(),
      this.db
        .selectFrom('auditLog')
        .leftJoin('users', 'users.id', 'auditLog.userId')
        .select(['auditLog.action', 'auditLog.createdAt', 'users.fullName as person', 'auditLog.after'])
        .where('auditLog.companyId', '=', session.companyId)
        .where('auditLog.entityType', '=', 'invoice')
        .where('auditLog.entityId', '=', id)
        .orderBy('auditLog.createdAt')
        .execute(),
      this.db
        .selectFrom('invoices')
        .select(['id', 'number', 'status', 'grandTotal', 'currency'])
        .where('originalInvoiceId', '=', id)
        .orderBy('createdAt')
        .execute(),
    ]);

    const current = documents.at(-1);
    const isOpen = full.invoice.status === 'draft' || full.invoice.status === 'rejected';
    // A rejected invoice shows the authority's reasons first, then our own check of the fixed version.
    const problems = findings.filter((finding) =>
      finding.documentId ? finding.documentId === current?.id : isOpen,
    );
    const timeline: TimelineEvent[] = history.map((entry) => {
      const known = ACTIONS[entry.action];
      const reasons = entry.action === 'invoice.rejected' ? this.reasonsAt(findings, entry.createdAt) : null;
      return {
        at: entry.createdAt,
        kind: known?.kind ?? 'person',
        title: known?.title ?? entry.action,
        detail: reasons,
        person: entry.person,
      };
    });
    for (const one of submissions) {
      if (one.sentAt)
        timeline.push({
          at: one.sentAt,
          kind: 'sent',
          title: `Sent to ${RECEIVER[one.channel]}`,
          detail: `Try ${one.tryNumber}`,
          person: null,
        });
      if (one.result === 'no_reply' && one.finishedAt)
        timeline.push({
          at: one.finishedAt,
          kind: 'waiting',
          title: 'No reply',
          detail: 'The same file will go again.',
          person: null,
        });
    }
    timeline.sort((a, b) => a.at.getTime() - b.at.getTime());
    const next = submissions.find((one) => one.result === 'queued');
    return {
      ...full,
      documents,
      submissions,
      problems,
      creditNotes,
      timeline,
      nextTryAt: next?.sendAfter ?? null,
    };
  }

  private reasonsAt(
    findings: { documentId: string | null; source: string; checkedAt: Date; message: string }[],
    at: Date,
  ) {
    // The reasons and the audit row are saved in one transaction, so they share the same time.
    return (
      findings
        .filter((finding) => finding.source === 'authority' && finding.checkedAt.getTime() === at.getTime())
        .map((finding) => finding.message)
        .join(' ') || null
    );
  }
}
