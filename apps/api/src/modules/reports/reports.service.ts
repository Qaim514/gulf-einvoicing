import { Injectable } from '@nestjs/common';
import { type RawBuilder, sql } from 'kysely';
import type { Session } from '../../common/session.js';
import { Config } from '../../config/config.js';
import { Database } from '../../database/database.js';

export interface AttentionItem {
  id: string;
  number: string;
  customerName: string | null;
  problem: 'late' | 'rejected' | 'nearly_late' | 'silent';
  detail: string | null;
  sendDeadlineAt: Date | null;
  tries: number;
}

/** Keeps a person who works in one branch away from the others. */
const inBranch = (session: Session, column: RawBuilder<unknown>) =>
  session.branchId ? sql`and ${column} = ${session.branchId}` : sql``;

@Injectable()
export class ReportsService {
  constructor(
    private readonly config: Config,
    private readonly db: Database,
  ) {}

  /** Invoices that need a person, the most urgent first. */
  async attention(session: Session): Promise<AttentionItem[]> {
    const { rows } = await sql<AttentionItem>`
      select i.id, i.number, c.legal_name as customer_name, i.send_deadline_at, coalesce(t.tries, 0)::int as tries,
        case
          when i.send_deadline_at < now() then 'late'
          when i.status = 'rejected' then 'rejected'
          when i.send_deadline_at < now() + ${this.config.DEADLINE_ALERT_HOURS} * interval '1 hour' then 'nearly_late'
          else 'silent'
        end as problem,
        case when i.status = 'rejected' then (
          select string_agg(r.message, ' ') from rule_results r
          where r.document_id = d.id and r.source = 'authority' and r.level = 'error') end as detail
      from invoices i
      left join customers c on c.id = i.customer_id
      left join lateral (select id from documents where invoice_id = i.id order by created_at desc limit 1) d on true
      left join lateral (select count(*) filter (where result = 'no_reply') as tries from submissions where document_id = d.id) t on true
      where i.company_id = ${session.companyId} ${inBranch(session, sql.ref('i.branch_id'))} and i.status in ('issued', 'rejected')
        and (i.status = 'rejected' or t.tries > 0
          or i.send_deadline_at < now() + ${this.config.DEADLINE_ALERT_HOURS} * interval '1 hour')
      order by i.send_deadline_at nulls last, i.created_at
      limit 200`.execute(this.db);
    return rows;
  }

  async dashboard(session: Session) {
    const [counts, waiting, attention, received] = await Promise.all([
      this.db
        .selectFrom('invoices')
        .select((eb) => ['status', eb.fn.countAll<string>().as('count')])
        .where('companyId', '=', session.companyId)
        .$if(Boolean(session.branchId), (query) => query.where('branchId', '=', session.branchId!))
        .groupBy('status')
        .execute(),
      // Everything that still has a time limit, for the line on the dashboard.
      this.db
        .selectFrom('invoices')
        .select(['id', 'number', 'status', 'sendDeadlineAt'])
        .where('companyId', '=', session.companyId)
        .$if(Boolean(session.branchId), (query) => query.where('branchId', '=', session.branchId!))
        .where('status', 'in', ['issued', 'rejected'])
        .where('sendDeadlineAt', 'is not', null)
        .orderBy('sendDeadlineAt')
        .limit(200)
        .execute(),
      this.attention(session),
      session.branchId ? { waiting: 0, warnings: 0 } : this.received(session),
    ]);
    const byStatus = Object.fromEntries(counts.map((row) => [row.status, Number(row.count)]));
    return {
      counts: { draft: 0, issued: 0, accepted: 0, rejected: 0, ...byStatus },
      waiting,
      attention,
      received,
    };
  }

  /** Invoices from suppliers that wait for a decision, and how many of them have an open warning. */
  private async received(session: Session): Promise<{ waiting: number; warnings: number }> {
    const { rows } = await sql<{ waiting: number; warnings: number }>`
      select count(*)::int as waiting,
        count(*) filter (where exists (select from signals s where s.received_id = r.id and s.status <> 'fine'))::int as warnings
      from received_invoices r where r.company_id = ${session.companyId} and r.status = 'waiting'`.execute(
      this.db,
    );
    return rows[0]!;
  }

  async auditLog(session: Session, page: number) {
    return this.db
      .selectFrom('auditLog')
      .leftJoin('users', 'users.id', 'auditLog.userId')
      .leftJoin('apiKeys', 'apiKeys.id', 'auditLog.apiKeyId')
      .select([
        'auditLog.id',
        'auditLog.action',
        'auditLog.entityType',
        'auditLog.entityId',
        'auditLog.before',
        'auditLog.after',
        'auditLog.createdAt',
        'users.fullName as person',
        'apiKeys.name as apiKey',
      ])
      .where('auditLog.companyId', '=', session.companyId)
      .orderBy('auditLog.createdAt', 'desc')
      .orderBy('auditLog.id', 'desc')
      .limit(50)
      .offset((page - 1) * 50)
      .execute();
  }
}
