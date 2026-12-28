import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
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
      where i.company_id = ${session.companyId} and i.status in ('issued', 'rejected')
        and (i.status = 'rejected' or t.tries > 0
          or i.send_deadline_at < now() + ${this.config.DEADLINE_ALERT_HOURS} * interval '1 hour')
      order by i.send_deadline_at nulls last, i.created_at
      limit 200`.execute(this.db);
    return rows;
  }

  async dashboard(session: Session) {
    const [counts, month, attention] = await Promise.all([
      this.db
        .selectFrom('invoices')
        .select((eb) => ['status', eb.fn.countAll<string>().as('count')])
        .where('companyId', '=', session.companyId)
        .groupBy('status')
        .execute(),
      sql<{ day: string; accepted: number; total: string }>`
        select issue_date::text as day, count(*)::int as accepted,
          sum(case type when 'credit_note' then -grand_total_local else grand_total_local end)::text as total
        from invoices
        where company_id = ${session.companyId} and status = 'accepted' and issue_date > current_date - 30
        group by issue_date order by issue_date`.execute(this.db),
      this.attention(session),
    ]);
    const byStatus = Object.fromEntries(counts.map((row) => [row.status, Number(row.count)]));
    return {
      counts: { draft: 0, issued: 0, accepted: 0, rejected: 0, ...byStatus },
      lastDays: month.rows,
      attention,
    };
  }

  async auditLog(session: Session, page: number) {
    return this.db
      .selectFrom('auditLog')
      .leftJoin('users', 'users.id', 'auditLog.userId')
      .select([
        'auditLog.id',
        'auditLog.action',
        'auditLog.entityType',
        'auditLog.entityId',
        'auditLog.before',
        'auditLog.after',
        'auditLog.createdAt',
        'users.fullName as person',
      ])
      .where('auditLog.companyId', '=', session.companyId)
      .orderBy('auditLog.createdAt', 'desc')
      .orderBy('auditLog.id', 'desc')
      .limit(50)
      .offset((page - 1) * 50)
      .execute();
  }
}
