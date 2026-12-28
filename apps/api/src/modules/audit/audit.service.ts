import { Injectable } from '@nestjs/common';
import { requestContext } from '../../common/request-context.js';
import type { Db } from '../../database/database.js';

export interface AuditEntry {
  companyId: string;
  /** Empty when the system made the change. */
  userId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: object | null;
  after?: object | null;
}

@Injectable()
export class AuditService {
  /** Call this inside the same transaction as the change, so neither exists without the other. */
  async record(db: Db, entry: AuditEntry): Promise<void> {
    const { before, after, ...rest } = entry;
    await db
      .insertInto('auditLog')
      .values({
        ...rest,
        apiKeyId: requestContext.getStore()?.apiKeyId ?? null,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
      })
      .execute();
  }
}
