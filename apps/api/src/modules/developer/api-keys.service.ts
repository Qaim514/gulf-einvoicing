import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { apiKeyInput } from '@gulf/contracts';
import { sql } from 'kysely';
import type { z } from 'zod';
import { notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';

const hash = (key: string): Buffer => createHash('sha256').update(key).digest();

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly db: Database,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  /** The answer holds the key. It is the only time that anyone sees it. */
  create(session: Session, input: z.output<typeof apiKeyInput>) {
    const key = `gk_${session.isTest ? 'test' : 'live'}_${randomBytes(24).toString('base64url')}`;
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('apiKeys')
        .values({
          ...input,
          companyId: session.companyId,
          start: key.slice(0, 12),
          keySha256: hash(key),
          createdBy: session.userId,
        })
        .returning(['id', 'name', 'start', 'role', 'branchId', 'createdAt'])
        .executeTakeFirstOrThrow();
      await this.record(trx, session, 'api_key.created', row.id, { name: row.name, role: row.role });
      return { ...row, key };
    });
  }

  list(session: Session) {
    return this.db
      .selectFrom('apiKeys')
      .innerJoin('users', 'users.id', 'apiKeys.createdBy')
      .select(['apiKeys.id', 'apiKeys.name', 'apiKeys.start', 'apiKeys.role', 'apiKeys.branchId'])
      .select(['apiKeys.createdAt', 'apiKeys.lastUsedAt', 'users.fullName as person'])
      .where('apiKeys.companyId', '=', session.companyId)
      .where('apiKeys.revokedAt', 'is', null)
      .orderBy('apiKeys.createdAt', 'desc')
      .execute();
  }

  revoke(session: Session, id: string) {
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .updateTable('apiKeys')
        .set({ revokedAt: new Date() })
        .where('companyId', '=', session.companyId)
        .where('id', '=', id)
        .where('revokedAt', 'is', null)
        .returning(['name'])
        .executeTakeFirst();
      if (!row) throw notFound('The key');
      await this.record(trx, session, 'api_key.revoked', id, row);
      return { ok: true };
    });
  }

  /** Who a key speaks for: the person who made it, but with the role and the branch of the key. */
  async readSession(key: string): Promise<Session | null> {
    if (!/^gk_(test|live)_[\w-]{32}$/.test(key)) return null;
    const row = await this.db
      .selectFrom('apiKeys')
      .select(['id', 'companyId', 'createdBy', 'role', 'branchId'])
      .where('keySha256', '=', hash(key))
      .where('revokedAt', 'is', null)
      .executeTakeFirst();
    const session = row && (await this.auth.findSession(row.createdBy, row.companyId));
    if (!session) return null;
    // Once a minute is enough to see whether a key is still in use.
    await this.db
      .updateTable('apiKeys')
      .set({ lastUsedAt: new Date() })
      .where('id', '=', row.id)
      .where(sql<boolean>`(last_used_at is null or last_used_at < now() - interval '1 minute')`)
      .execute();
    return { ...session, role: row.role, branchId: row.branchId, apiKeyId: row.id };
  }

  private record(
    db: Parameters<AuditService['record']>[0],
    session: Session,
    action: string,
    id: string,
    after: object,
  ) {
    return this.audit.record(db, {
      companyId: session.companyId,
      userId: session.userId,
      action,
      entityType: 'api_key',
      entityId: id,
      after,
    });
  }
}
