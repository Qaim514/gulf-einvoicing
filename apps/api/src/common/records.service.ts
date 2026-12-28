import { sql } from 'kysely';
import type { AuditService } from '../modules/audit/audit.service.js';
import type { Database, Trx } from '../database/database.js';
import { notFound } from './errors.js';
import type { Session } from './session.js';

type Table = 'customers' | 'products' | 'suppliers';

/**
 * Create, read, change and archive for the simple lists. Every query filters by
 * company, and nothing is deleted, because old invoices still point to it.
 */
export abstract class RecordsService<T extends Table, Values extends object> {
  protected abstract readonly table: T;
  protected abstract readonly label: string;
  /** The columns that the search box looks in. */
  protected abstract readonly searchIn: string[];

  constructor(
    protected readonly db: Database,
    protected readonly audit: AuditService,
  ) {}

  // Kysely cannot type a table chosen at run time, so the subclasses fix the types.
  private get any() {
    return this.db as any;
  }

  list(session: Session, search?: string): Promise<any[]> {
    let query = this.any
      .selectFrom(this.table)
      .selectAll()
      .where('companyId', '=', session.companyId)
      .where('archivedAt', 'is', null);
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      query = query.where(
        sql`concat_ws(' ', ${sql.join(this.searchIn.map((name) => sql.ref(name)))}) ilike ${pattern}`,
      );
    }
    return query.orderBy(this.searchIn[0]).limit(500).execute();
  }

  async get(session: Session, id: string): Promise<any> {
    const row = await this.any
      .selectFrom(this.table)
      .selectAll()
      .where('companyId', '=', session.companyId)
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) throw notFound(this.label);
    return row;
  }

  create(session: Session, values: Values): Promise<any> {
    return this.db.transaction().execute((trx) => this.insert(trx, session, values));
  }

  /** Creates a row inside a transaction that is already open. */
  async insert(trx: Trx, session: Session, values: Values): Promise<any> {
    const after = await (trx as any)
      .insertInto(this.table)
      .values({ ...values, companyId: session.companyId })
      .returningAll()
      .executeTakeFirstOrThrow();
    await this.record(trx, session, 'created', after.id, null, after);
    return after;
  }

  update(
    session: Session,
    id: string,
    values: Values | { archivedAt: Date },
    action = 'changed',
  ): Promise<any> {
    return this.db.transaction().execute(async (trx) => {
      const mine = (query: any) => query.where('companyId', '=', session.companyId).where('id', '=', id);
      const before = await mine((trx as any).selectFrom(this.table).selectAll())
        .forUpdate()
        .executeTakeFirst();
      if (!before) throw notFound(this.label);
      const after = await mine((trx as any).updateTable(this.table).set({ ...values, updatedAt: new Date() }))
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.record(trx, session, action, id, before, after);
      return after;
    });
  }

  archive(session: Session, id: string): Promise<any> {
    return this.update(session, id, { archivedAt: new Date() }, 'archived');
  }

  private record(
    trx: any,
    session: Session,
    action: string,
    entityId: string,
    before: object | null,
    after: object,
  ) {
    const entityType = this.table.slice(0, -1);
    return this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action: `${entityType}.${action}`,
      entityType,
      entityId,
      before,
      after,
    });
  }
}
