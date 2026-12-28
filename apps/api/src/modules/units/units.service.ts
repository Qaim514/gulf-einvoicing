import { Injectable } from '@nestjs/common';
import { readCertificate } from '@gulf/core';
import { notFound } from '../../common/errors.js';
import type { Db } from '../../database/database.js';
import { createTestCertificate } from './keys.js';
import { SecretStore } from './secret-store.js';

@Injectable()
export class UnitsService {
  constructor(private readonly secrets: SecretStore) {}

  /** A new Saudi branch starts with one test unit, so it can try everything without ZATCA. */
  async createTestUnit(db: Db, branch: { id: string; companyId: string; name: string }, legalName: string) {
    const secret = await createTestCertificate(legalName);
    return db
      .insertInto('units')
      .values({
        companyId: branch.companyId,
        branchId: branch.id,
        name: branch.name,
        mode: 'test',
        certificateRef: await this.secrets.save(secret),
        certificateExpiresAt: readCertificate(secret.certificatePem).expiresAt,
      })
      .returning(['id', 'name', 'mode', 'lastCounter', 'certificateExpiresAt'])
      .executeTakeFirstOrThrow();
  }

  /**
   * The newest server unit of a branch signs, so a new certificate is used from the next invoice on.
   * With lock, the next document of this unit waits, so the chain cannot split.
   */
  async pick(db: Db, branchId: string, options: { lock?: boolean } = {}) {
    let query = db
      .selectFrom('units')
      .selectAll()
      .where('branchId', '=', branchId)
      // A shop computer has its own key, which the server does not know.
      .where('kind', '=', 'server')
      .orderBy('createdAt', 'desc')
      .limit(1);
    if (options.lock) query = query.forUpdate();
    const unit = await query.executeTakeFirst();
    if (!unit) throw notFound('The Saudi unit');
    return unit;
  }

  list(db: Db, companyId: string) {
    return db
      .selectFrom('units')
      .select(['id', 'branchId', 'name', 'mode', 'lastCounter', 'certificateExpiresAt', 'createdAt'])
      .where('companyId', '=', companyId)
      .orderBy('createdAt')
      .execute();
  }
}
