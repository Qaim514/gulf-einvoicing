import { Injectable } from '@nestjs/common';
import type { newCompanyInput, registerInput, userChange, userInput } from '@gulf/contracts';
import { jwtVerify, SignJWT } from 'jose';
import { sql } from 'kysely';
import type { z } from 'zod';
import { AppError, conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Config } from '../../config/config.js';
import { Database, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { checkPassword, hashPassword } from './password.js';

export const SESSION_COOKIE = 'session';
export const SESSION_HOURS = 12;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

@Injectable()
export class AuthService {
  private readonly secret: Uint8Array;

  constructor(
    config: Config,
    private readonly db: Database,
    private readonly companies: CompaniesService,
    private readonly audit: AuditService,
  ) {
    this.secret = new TextEncoder().encode(config.SESSION_SECRET);
  }

  /** Opens an account: one company and its owner. */
  async register(input: z.output<typeof registerInput>): Promise<string> {
    const passwordHash = await hashPassword(input.password);
    const { userId, companyId } = await this.db.transaction().execute(async (trx) => {
      const user = await trx
        .insertInto('users')
        .values({ email: input.email, fullName: input.fullName, passwordHash })
        .returning('id')
        .executeTakeFirstOrThrow();
      return { userId: user.id, companyId: await this.addOwnCompany(trx, user.id, input.company) };
    });
    return this.createToken(userId, companyId);
  }

  /** Another company for a person who is logged in. Nothing is shared between the two. */
  async addCompany(session: Session, input: z.output<typeof newCompanyInput>): Promise<string> {
    const companyId = await this.db
      .transaction()
      .execute((trx) => this.addOwnCompany(trx, session.userId, input));
    return this.createToken(session.userId, companyId);
  }

  /** Opens the test company of this company, and makes it the first time. Everyone with access comes along. */
  async openTestCompany(session: Session): Promise<string> {
    if (session.isTest) throw conflict('This is already a test company.');
    const testId = await this.db.transaction().execute(async (trx) => {
      const { id, isNew } = await this.companies.testCompany(trx, session.companyId);
      if (isNew) {
        await sql`
          insert into memberships (company_id, user_id, role)
          select ${id}, user_id, role from memberships
          where company_id = ${session.companyId} and disabled_at is null`.execute(trx);
        await this.audit.record(trx, {
          companyId: id,
          userId: session.userId,
          action: 'company.created',
          entityType: 'company',
          entityId: id,
          after: { testOf: session.companyId },
        });
      }
      return id;
    });
    return this.openCompany(session, testId);
  }

  private async addOwnCompany(
    trx: Trx,
    userId: string,
    input: z.output<typeof newCompanyInput>,
  ): Promise<string> {
    const company = await this.companies.create(trx, input);
    await trx.insertInto('memberships').values({ companyId: company.id, userId, role: 'owner' }).execute();
    await trx.updateTable('users').set({ lastCompanyId: company.id }).where('id', '=', userId).execute();
    await this.audit.record(trx, {
      companyId: company.id,
      userId,
      action: 'company.created',
      entityType: 'company',
      entityId: company.id,
      after: { legalName: company.legalName, country: company.country },
    });
    return company.id;
  }

  async login(email: string, password: string): Promise<string> {
    const user = await this.db
      .selectFrom('users')
      .select(['id', 'passwordHash', 'failedLogins', 'lockedUntil', 'lastCompanyId'])
      .where((eb) => eb(eb.fn('lower', ['email']), '=', email))
      .executeTakeFirst();
    const refused = new AppError(401, 'The email or password is wrong.');
    if (!user) {
      await hashPassword(password); // Takes as long as a real check, so it does not reveal who has an account.
      throw refused;
    }
    if (user.lockedUntil && user.lockedUntil > new Date())
      throw new AppError(429, `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`);
    if (!(await checkPassword(password, user.passwordHash))) {
      const failedLogins = user.failedLogins + 1;
      const isLocked = failedLogins >= MAX_FAILURES;
      await this.db
        .updateTable('users')
        .set({
          failedLogins: isLocked ? 0 : failedLogins,
          lockedUntil: isLocked ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        })
        .where('id', '=', user.id)
        .execute();
      throw refused;
    }
    const memberships = await this.listCompanies(user.id);
    const company = memberships.find((one) => one.id === user.lastCompanyId) ?? memberships[0];
    if (!company) throw refused;
    await this.db
      .updateTable('users')
      .set({ failedLogins: 0, lockedUntil: null })
      .where('id', '=', user.id)
      .execute();
    return this.createToken(user.id, company.id);
  }

  /** The companies that a person may open, by name. */
  listCompanies(userId: string) {
    return this.db
      .selectFrom('memberships')
      .innerJoin('companies', 'companies.id', 'memberships.companyId')
      .select(['companies.id', 'companies.legalName', 'companies.country', 'memberships.role'])
      .select(sql<boolean>`companies.test_of is not null`.as('isTest'))
      .where('memberships.userId', '=', userId)
      .where('memberships.disabledAt', 'is', null)
      .orderBy('companies.legalName')
      .execute();
  }

  async openCompany(session: Session, companyId: string): Promise<string> {
    const memberships = await this.listCompanies(session.userId);
    if (!memberships.some((one) => one.id === companyId)) throw notFound('The company');
    await this.db
      .updateTable('users')
      .set({ lastCompanyId: companyId })
      .where('id', '=', session.userId)
      .execute();
    return this.createToken(session.userId, companyId);
  }

  private createToken(userId: string, companyId: string): Promise<string> {
    return new SignJWT({ companyId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime(`${SESSION_HOURS}h`)
      .sign(this.secret);
  }

  /** Reads the membership from the database each time, so a removed person loses access at once. */
  async readSession(token: string | undefined): Promise<Session | null> {
    if (!token) return null;
    let payload: { sub?: string; companyId?: unknown };
    try {
      ({ payload } = await jwtVerify(token, this.secret, { algorithms: ['HS256'] }));
    } catch {
      return null;
    }
    return this.findSession(payload.sub!, payload.companyId as string);
  }

  async findSession(userId: string, companyId: string): Promise<Session | null> {
    const row = await this.db
      .selectFrom('memberships')
      .innerJoin('users', 'users.id', 'memberships.userId')
      .innerJoin('companies', 'companies.id', 'memberships.companyId')
      .select([
        'memberships.userId',
        'memberships.companyId',
        'memberships.branchId',
        'memberships.role',
        'users.email',
        'users.fullName',
        'companies.country',
        'companies.legalName as companyName',
      ])
      .select(sql<boolean>`companies.test_of is not null`.as('isTest'))
      .where('memberships.userId', '=', userId)
      .where('memberships.companyId', '=', companyId)
      .where('memberships.disabledAt', 'is', null)
      .executeTakeFirst();
    return (row as Session | undefined) ?? null;
  }

  listUsers(session: Session) {
    return this.db
      .selectFrom('memberships')
      .innerJoin('users', 'users.id', 'memberships.userId')
      .select([
        'users.id',
        'users.email',
        'users.fullName',
        'memberships.role',
        'memberships.branchId',
        'memberships.disabledAt',
        'memberships.createdAt',
      ])
      .where('memberships.companyId', '=', session.companyId)
      .orderBy('memberships.createdAt')
      .execute();
  }

  /** Adds a person to this company. Someone who already has an account keeps their password. */
  async addUser(session: Session, input: z.output<typeof userInput>) {
    if (input.role === 'owner' && input.branchId) throw conflict('An owner always sees every branch.');
    const passwordHash = await hashPassword(input.password);
    return this.db.transaction().execute(async (trx) => {
      const known = await trx
        .selectFrom('users')
        .select(['id', 'email', 'fullName'])
        .where((eb) => eb(eb.fn('lower', ['email']), '=', input.email))
        .executeTakeFirst();
      const user =
        known ??
        (await trx
          .insertInto('users')
          .values({ email: input.email, fullName: input.fullName, passwordHash })
          .returning(['id', 'email', 'fullName'])
          .executeTakeFirstOrThrow());
      const membership = await trx
        .insertInto('memberships')
        .values({
          companyId: session.companyId,
          userId: user.id,
          role: input.role,
          branchId: input.branchId,
        })
        .onConflict((already) => already.doNothing())
        .returning(['role', 'branchId', 'disabledAt', 'createdAt'])
        .executeTakeFirst();
      if (!membership) throw conflict('This person is already in the company.');
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'user.created',
        entityType: 'user',
        entityId: user.id,
        after: { email: user.email, role: input.role, branchId: input.branchId },
      });
      return { ...user, ...membership, hadAccount: Boolean(known) };
    });
  }

  async changeUser(session: Session, id: string, change: z.output<typeof userChange>) {
    if (id === session.userId) throw conflict('You cannot change your own role or access.');
    return this.db.transaction().execute(async (trx) => {
      const before = await trx
        .selectFrom('memberships')
        .select(['userId as id', 'role', 'branchId', 'disabledAt'])
        .where('companyId', '=', session.companyId)
        .where('userId', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!before) throw notFound('The user');
      const role = change.role ?? before.role;
      const after = await trx
        .updateTable('memberships')
        .set({
          role,
          branchId:
            role === 'owner' ? null : change.branchId === undefined ? before.branchId : change.branchId,
          disabledAt: change.disabled === undefined ? before.disabledAt : change.disabled ? new Date() : null,
        })
        .where('companyId', '=', session.companyId)
        .where('userId', '=', id)
        .returning(['userId as id', 'role', 'branchId', 'disabledAt'])
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'user.changed',
        entityType: 'user',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }
}
