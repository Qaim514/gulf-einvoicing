import { Injectable } from '@nestjs/common';
import type { companyInput, newCompanyInput } from '@gulf/contracts';
import { isSaudiTaxNumber, isUaeTaxNumber, type Country } from '@gulf/core';
import type { z } from 'zod';
import { AppError } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { BranchesService } from './branches.service.js';

@Injectable()
export class CompaniesService {
  constructor(
    private readonly db: Database,
    private readonly branches: BranchesService,
    private readonly audit: AuditService,
  ) {}

  private checkTaxNumber(country: Country, taxNumber: string): void {
    const isValid = country === 'SA' ? isSaudiTaxNumber(taxNumber) : isUaeTaxNumber(taxNumber);
    if (isValid) return;
    const message =
      country === 'SA'
        ? 'A Saudi tax number has 15 digits and starts and ends with 3.'
        : 'A UAE tax number has 15 digits, starts with 1 and ends with 03.';
    throw new AppError(400, message, { problems: [{ field: 'taxNumber', message }] });
  }

  /** A new company starts with one main branch. */
  async create(trx: Trx, input: z.output<typeof newCompanyInput>) {
    this.checkTaxNumber(input.country, input.taxNumber);
    const company = await trx.insertInto('companies').values(input).returningAll().executeTakeFirstOrThrow();
    await this.branches.insert(trx, company, {
      name: 'Main',
      code: 'MAIN',
      isMain: true,
      registrationNumber: null,
      street: null,
      buildingNumber: null,
      district: null,
      city: null,
      regionCode: null,
      postalCode: null,
    });
    return company;
  }

  get(session: Session) {
    return this.db
      .selectFrom('companies')
      .selectAll()
      .where('id', '=', session.companyId)
      .executeTakeFirstOrThrow();
  }

  async update(session: Session, input: z.output<typeof companyInput>) {
    this.checkTaxNumber(session.country, input.taxNumber);
    return this.db.transaction().execute(async (trx) => {
      const before = await trx
        .selectFrom('companies')
        .selectAll()
        .where('id', '=', session.companyId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const after = await trx
        .updateTable('companies')
        .set({ ...input, updatedAt: new Date() })
        .where('id', '=', session.companyId)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'company.changed',
        entityType: 'company',
        entityId: session.companyId,
        before,
        after,
      });
      return after;
    });
  }
}
