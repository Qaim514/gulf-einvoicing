import { Injectable } from '@nestjs/common';
import type { branchInput, newBranchInput } from '@gulf/contracts';
import type { z } from 'zod';
import { AppError, conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database, type Db, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { UnitsService } from '../units/units.service.js';

type NewBranch = z.output<typeof newBranchInput> & { isMain?: boolean };

const ADDRESS = ['street', 'buildingNumber', 'district', 'city', 'regionCode', 'postalCode'] as const;

/** Each branch has its own invoice numbers and, in Saudi Arabia, its own unit, certificate and chain. */
@Injectable()
export class BranchesService {
  constructor(
    private readonly db: Database,
    private readonly units: UnitsService,
    private readonly audit: AuditService,
  ) {}

  /** An address is either complete or left out. Half an address would mix two places on one invoice. */
  private checkAddress(input: z.output<typeof branchInput>): void {
    if (!ADDRESS.some((field) => input[field])) return;
    const problems = (['street', 'city'] as const)
      .filter((field) => !input[field])
      .map((field) => ({
        field,
        message: `Fill in the ${field}, or empty the whole address to use the company address.`,
      }));
    if (problems.length > 0) throw new AppError(400, problems[0]!.message, { problems });
  }

  async insert(trx: Trx, company: { id: string; country: string; legalName: string }, input: NewBranch) {
    const branch = await trx
      .insertInto('branches')
      .values({ ...input, companyId: company.id })
      .returningAll()
      .executeTakeFirstOrThrow();
    const start = input.isMain ? '' : `${input.code}-`;
    await trx
      .insertInto('numberSeries')
      .values([
        { companyId: company.id, branchId: branch.id, invoiceType: 'invoice', prefix: `${start}INV-` },
        { companyId: company.id, branchId: branch.id, invoiceType: 'credit_note', prefix: `${start}CN-` },
      ])
      .execute();
    if (company.country === 'SA') await this.units.createTestUnit(trx, branch, company.legalName);
    return branch;
  }

  create(session: Session, input: z.output<typeof newBranchInput>) {
    this.checkAddress(input);
    return this.db.transaction().execute(async (trx) => {
      const branch = await this.insert(
        trx,
        { id: session.companyId, country: session.country, legalName: session.companyName },
        input,
      );
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'branch.created',
        entityType: 'branch',
        entityId: branch.id,
        after: branch,
      });
      return branch;
    });
  }

  update(session: Session, id: string, input: z.output<typeof branchInput>) {
    this.checkAddress(input);
    return this.db.transaction().execute(async (trx) => {
      const before = await trx
        .selectFrom('branches')
        .selectAll()
        .where('companyId', '=', session.companyId)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!before) throw notFound('The branch');
      if (before.isMain && (input.registrationNumber || ADDRESS.some((field) => input[field])))
        throw conflict('The main branch uses the details of the company. Change them there.');
      const after = await trx
        .updateTable('branches')
        .set({ ...input, updatedAt: new Date() })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'branch.changed',
        entityType: 'branch',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  list(session: Session) {
    let query = this.db
      .selectFrom('branches')
      .selectAll()
      .where('companyId', '=', session.companyId)
      .orderBy('isMain', 'desc')
      .orderBy('name');
    if (session.branchId) query = query.where('id', '=', session.branchId);
    return query.execute();
  }

  /** The branch for a new invoice: the wanted one, the person's own, or the main one. */
  async choose(db: Db, session: Session, wanted: string | null | undefined): Promise<string> {
    if (session.branchId && wanted && wanted !== session.branchId) throw notFound('The branch');
    const id = session.branchId ?? wanted;
    let query = db.selectFrom('branches').select('id').where('companyId', '=', session.companyId);
    query = id ? query.where('id', '=', id) : query.where('isMain', '=', true);
    const branch = await query.executeTakeFirst();
    if (!branch) throw notFound('The branch');
    return branch.id;
  }
}
