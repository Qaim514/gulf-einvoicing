import { Injectable } from '@nestjs/common';
import { readCertificate } from '@gulf/core';
import { notFound } from '../../common/errors.js';
import type { Db } from '../../database/database.js';
import { createTestCertificate } from './keys.js';
import { SecretStore } from './secret-store.js';

@Injectable()
export class UnitsService {
  constructor(private readonly secrets: SecretStore) {}

  /** A new Saudi company starts with one test unit, so it can try everything without ZATCA. */
  async createTestUnit(db: Db, companyId: string, legalName: string, name = 'Main') {
    const secret = await createTestCertificate(legalName);
    return db
      .insertInto('units')
      .values({
        companyId,
        name,
        mode: 'test',
        certificateRef: await this.secrets.save(secret),
        certificateExpiresAt: readCertificate(secret.certificatePem).expiresAt,
      })
      .returning(['id', 'name', 'mode', 'lastCounter', 'certificateExpiresAt'])
      .executeTakeFirstOrThrow();
  }

  /** The unit that signs. With lock, the next document of this unit waits, so the chain cannot split. */
  async pick(db: Db, companyId: string, options: { id?: string; lock?: boolean } = {}) {
    let query = db
      .selectFrom('units')
      .selectAll()
      .where('companyId', '=', companyId)
      .orderBy('createdAt')
      .limit(1);
    if (options.id) query = query.where('id', '=', options.id);
    if (options.lock) query = query.forUpdate();
    const unit = await query.executeTakeFirst();
    if (!unit) throw notFound('The Saudi unit');
    return unit;
  }

  list(db: Db, companyId: string) {
    return db
      .selectFrom('units')
      .select(['id', 'name', 'mode', 'lastCounter', 'certificateExpiresAt', 'createdAt'])
      .where('companyId', '=', companyId)
      .orderBy('createdAt')
      .execute();
  }
}
