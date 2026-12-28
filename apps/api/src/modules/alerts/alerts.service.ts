import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { sql } from 'kysely';
import { createTransport, type Transporter } from 'nodemailer';
import { Config } from '../../config/config.js';
import { Database } from '../../database/database.js';

/** Tells the accountant about a problem. The unique problem key means one problem, one email. */
@Injectable()
export class AlertsService implements OnModuleDestroy {
  private readonly logger = new Logger(AlertsService.name);
  private readonly mail: Transporter;

  constructor(
    private readonly config: Config,
    private readonly db: Database,
  ) {
    this.mail = createTransport(config.SMTP_URL);
  }

  /** Warns before the 24-hour limit of a Saudi consumer invoice passes. */
  async findNearDeadlines(): Promise<void> {
    await sql`
      insert into alerts (company_id, invoice_id, kind, problem_key, message)
      select i.company_id, i.id, 'deadline', 'deadline:' || i.id,
        'Invoice ' || i.number || ' must reach the tax authority before '
          || to_char(i.send_deadline_at at time zone case c.country when 'SA' then 'Asia/Riyadh' else 'Asia/Dubai' end,
                     'YYYY-MM-DD HH24:MI') || ' local time.'
      from invoices i join companies c on c.id = i.company_id
      where i.status in ('issued', 'rejected')
        and i.send_deadline_at < now() + ${this.config.DEADLINE_ALERT_HOURS} * interval '1 hour'
      on conflict (problem_key) do nothing`.execute(this.db);
  }

  /** A row stays locked while its email goes out, so two workers never send the same one. */
  async sendWaiting(): Promise<number> {
    let sent = 0;
    for (;;) {
      const didSend = await this.db.transaction().execute(async (trx) => {
        const alert = await trx
          .selectFrom('alerts')
          .selectAll()
          .where('emailedAt', 'is', null)
          .orderBy('createdAt')
          .limit(1)
          .forUpdate()
          .skipLocked()
          .executeTakeFirst();
        if (!alert) return false;
        // An accountant of another branch does not hear about this invoice.
        const users = await trx
          .selectFrom('memberships')
          .innerJoin('users', 'users.id', 'memberships.userId')
          .innerJoin('invoices', 'invoices.companyId', 'memberships.companyId')
          .select(['users.email', 'memberships.role'])
          .where('invoices.id', '=', alert.invoiceId)
          .where('memberships.disabledAt', 'is', null)
          .where('memberships.role', 'in', ['accountant', 'owner'])
          .where((eb) =>
            eb.or([
              eb('memberships.branchId', 'is', null),
              eb('memberships.branchId', '=', eb.ref('invoices.branchId')),
            ]),
          )
          .execute();
        const accountants = users.filter((user) => user.role === 'accountant');
        await this.mail.sendMail({
          from: this.config.MAIL_FROM,
          to: (accountants.length ? accountants : users).map((user) => user.email),
          // The same ID each time lets a mail server drop a copy if the worker stops right here.
          messageId: `<${alert.id}@gulf-einvoicing>`,
          subject:
            alert.kind === 'rejected' ? 'An invoice was rejected' : 'An invoice is close to its time limit',
          text: `${alert.message}\n\nOpen it: ${this.config.WEB_URL}/invoices/${alert.invoiceId}\n`,
        });
        await trx.updateTable('alerts').set({ emailedAt: new Date() }).where('id', '=', alert.id).execute();
        return true;
      });
      if (!didSend) return sent;
      sent += 1;
    }
  }

  async run(): Promise<void> {
    await this.findNearDeadlines();
    await this.sendWaiting().catch((error: unknown) =>
      this.logger.warn(`The email will be tried again. ${String(error)}`),
    );
  }

  onModuleDestroy(): void {
    this.mail.close();
  }
}
