import { Injectable } from '@nestjs/common';
import type { supplierInput } from '@gulf/contracts';
import type { z } from 'zod';
import { AppError } from '../../common/errors.js';
import { RecordsService } from '../../common/records.service.js';
import type { Session } from '../../common/session.js';
import { Database } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';

type Values = z.output<typeof supplierInput>;

@Injectable()
export class SuppliersService extends RecordsService<'suppliers', Values> {
  protected readonly table = 'suppliers';
  protected readonly label = 'The supplier';
  protected readonly searchIn = ['legalName', 'taxNumber', 'email'];

  constructor(db: Database, audit: AuditService) {
    super(db, audit);
  }

  /** A changed bank account is the most common invoice fraud, so an owner has to do it. */
  override async update(
    session: Session,
    id: string,
    values: Values | { archivedAt: Date },
    action?: string,
  ): Promise<any> {
    if ('bankAccount' in values && session.role !== 'owner') {
      const before = await this.get(session, id);
      if (before.bankAccount !== values.bankAccount)
        throw new AppError(403, 'Only an owner can change the bank account of a supplier.');
    }
    return super.update(session, id, values, action);
  }
}
