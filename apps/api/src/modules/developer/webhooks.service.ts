import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { WebhookEvent, webhookInput } from '@gulf/contracts';
import { signMessage } from '@gulf/core';
import { sql } from 'kysely';
import type { z } from 'zod';
import { AppError, notFound } from '../../common/errors.js';
import { safeRequest } from '../../common/safe-http.js';
import type { Session } from '../../common/session.js';
import { waitAfter } from '../../common/wait.js';
import { Config } from '../../config/config.js';
import { Database, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { SecretStore } from '../units/secret-store.js';

/** With doubling waits from 5 seconds up to an hour, 20 tries cover about 10 hours. */
const MAX_TRIES = 20;
const AT_ONCE = 10;

@Injectable()
export class WebhooksService {
  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly secrets: SecretStore,
    private readonly audit: AuditService,
  ) {}

  list(session: Session) {
    return this.db
      .selectFrom('webhooks')
      .select(['id', 'url', 'events', 'createdAt'])
      .select([
        sql<number>`(select count(*)::int from webhook_messages where webhook_id = webhooks.id and next_try_at is not null)`.as(
          'waiting',
        ),
        sql<number>`(select count(*)::int from webhook_messages where webhook_id = webhooks.id and next_try_at is null and delivered_at is null)`.as(
          'failed',
        ),
      ])
      .where('companyId', '=', session.companyId)
      .where('removedAt', 'is', null)
      .orderBy('createdAt')
      .execute();
  }

  /** The answer holds the signing secret. It is the only time that anyone sees it. */
  async create(session: Session, input: z.output<typeof webhookInput>) {
    if (!this.config.ALLOW_LOCAL_LINKS && !input.url.startsWith('https://'))
      throw new AppError(400, 'Use an address that starts with https://.', {
        problems: [{ field: 'url', message: 'Use an address that starts with https://.' }],
      });
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const secretRef = await this.secrets.save({ secret });
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('webhooks')
        .values({ ...input, companyId: session.companyId, createdBy: session.userId, secretRef })
        .returning(['id', 'url', 'events', 'createdAt'])
        .executeTakeFirstOrThrow();
      await this.record(trx, session, 'webhook.created', row.id, { url: row.url, events: row.events });
      return { ...row, secret };
    });
  }

  private async find(session: Session, id: string) {
    const row = await this.db
      .selectFrom('webhooks')
      .select(['id', 'url'])
      .where('companyId', '=', session.companyId)
      .where('id', '=', id)
      .where('removedAt', 'is', null)
      .executeTakeFirst();
    if (!row) throw notFound('The webhook');
    return row;
  }

  async remove(session: Session, id: string) {
    const { url } = await this.find(session, id);
    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable('webhooks').set({ removedAt: new Date() }).where('id', '=', id).execute();
      await trx.updateTable('webhookMessages').set({ nextTryAt: null }).where('webhookId', '=', id).execute();
      await this.record(trx, session, 'webhook.removed', id, { url });
    });
    return { ok: true };
  }

  async messages(session: Session, id: string) {
    await this.find(session, id);
    return this.db
      .selectFrom('webhookMessages')
      .select([
        'id',
        'event',
        'body',
        'tries',
        'nextTryAt',
        'deliveredAt',
        'lastStatus',
        'lastError',
        'createdAt',
      ])
      .where('webhookId', '=', id)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .limit(50)
      .execute();
  }

  async sendTest(session: Session, id: string) {
    await this.find(session, id);
    await this.db
      .transaction()
      .execute((trx) => this.insert(trx, session.companyId, [id], 'test', { message: 'It works.' }));
    return { ok: true };
  }

  async sendAgain(session: Session, messageId: string) {
    const row = await this.db
      .updateTable('webhookMessages')
      .from('webhooks')
      .set({ nextTryAt: new Date(), deliveredAt: null, tries: 0 })
      .whereRef('webhooks.id', '=', 'webhookMessages.webhookId')
      .where('webhooks.removedAt', 'is', null)
      .where('webhookMessages.companyId', '=', session.companyId)
      .where('webhookMessages.id', '=', messageId)
      .returning('webhookMessages.id')
      .executeTakeFirst();
    if (!row) throw notFound('The message');
    return { ok: true };
  }

  /** Call this inside the transaction of the change. */
  async publish(trx: Trx, companyId: string, event: WebhookEvent, data: object): Promise<void> {
    const hooks = await trx
      .selectFrom('webhooks')
      .select('id')
      .where('companyId', '=', companyId)
      .where('removedAt', 'is', null)
      .where(sql<boolean>`${event} = any(events)`)
      .execute();
    await this.insert(
      trx,
      companyId,
      hooks.map((hook) => hook.id),
      event,
      data,
    );
  }

  private async insert(trx: Trx, companyId: string, webhookIds: string[], event: string, data: object) {
    if (webhookIds.length === 0) return;
    const body = JSON.stringify({ event, createdAt: new Date(), data });
    await trx
      .insertInto('webhookMessages')
      .values(webhookIds.map((webhookId) => ({ companyId, webhookId, event, body })))
      .execute();
  }

  /**
   * Sends everything that is due. The next try is planned before each request goes out, so a
   * worker that stops in the middle loses nothing. The other side can get a message twice.
   */
  async work(shouldStop: () => boolean): Promise<void> {
    while (!shouldStop()) {
      const due = await this.db
        .updateTable('webhookMessages')
        .set({
          tries: sql<number>`tries + 1`,
          nextTryAt: sql<Date>`now() + ${this.config.SEND_TIMEOUT_MS * 2} * interval '1 millisecond'`,
        })
        .where('id', 'in', (eb) =>
          eb
            .selectFrom('webhookMessages')
            .select('id')
            .where('nextTryAt', '<=', sql<Date>`now()`)
            .orderBy('nextTryAt')
            .limit(AT_ONCE)
            .forUpdate()
            .skipLocked(),
        )
        .returning(['id', 'webhookId', 'event', 'body', 'tries'])
        .execute();
      await Promise.all(due.map((message) => this.deliver(message)));
      if (due.length < AT_ONCE) return;
    }
  }

  private async deliver(message: {
    id: string;
    webhookId: string;
    event: string;
    body: string;
    tries: number;
  }) {
    const hook = await this.db
      .selectFrom('webhooks')
      .select(['url', 'secretRef'])
      .where('id', '=', message.webhookId)
      .executeTakeFirstOrThrow();
    let status: number | null = null;
    let error: string | null = null;
    try {
      const { secret } = await this.secrets.read<{ secret: string }>(hook.secretRef);
      const answer = await safeRequest(hook.url, {
        method: 'POST',
        body: message.body,
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Gulf-e-invoicing',
          'x-gulf-event': message.event,
          'x-gulf-message': message.id,
          'x-gulf-signature': signMessage(secret, message.body),
        },
        timeoutMs: this.config.SEND_TIMEOUT_MS,
        maxBytes: 100_000,
        allowInside: this.config.ALLOW_LOCAL_LINKS,
      });
      status = answer.status;
      if (status < 200 || status > 299) error = `The address answered with ${status}.`;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
    }
    const wait = waitAfter(message.tries, this.config.RETRY_BASE_MS, this.config.RETRY_MAX_MS);
    await this.db
      .updateTable('webhookMessages')
      .set({
        lastStatus: status,
        lastError: error,
        deliveredAt: error ? null : new Date(),
        nextTryAt:
          error && message.tries < MAX_TRIES ? sql<Date>`now() + ${wait} * interval '1 millisecond'` : null,
      })
      .where('id', '=', message.id)
      // Someone removed the webhook while this message was on its way.
      .where('nextTryAt', 'is not', null)
      .execute();
  }

  private record(trx: Trx, session: Session, action: string, id: string, after: object) {
    return this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action,
      entityType: 'webhook',
      entityId: id,
      after,
    });
  }
}
