import { Injectable } from '@nestjs/common';
import type { purchaseOrderInput } from '@gulf/contracts';
import { LOCAL_CURRENCY, localDateTime } from '@gulf/core';
import { sql } from 'kysely';
import type { z } from 'zod';
import { conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database, type Db, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { MatchingService } from './matching.service.js';

type Values = z.output<typeof purchaseOrderInput>;

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly db: Database,
    private readonly matching: MatchingService,
    private readonly audit: AuditService,
  ) {}

  list(session: Session) {
    return this.db
      .selectFrom('purchaseOrders')
      .innerJoin('suppliers', 'suppliers.id', 'purchaseOrders.supplierId')
      .select([
        'purchaseOrders.id',
        'purchaseOrders.number',
        'purchaseOrders.currency',
        'purchaseOrders.orderDate',
        'purchaseOrders.closedAt',
        'purchaseOrders.supplierId',
        'suppliers.legalName as supplierName',
      ])
      .select([
        sql<string>`(select round(sum(quantity * unit_price), 2) from purchase_order_lines where order_id = purchase_orders.id)`.as(
          'total',
        ),
        sql<string>`(select coalesce(sum(case type when 'invoice' then taxable_total else -taxable_total end), 0) from received_invoices where order_id = purchase_orders.id and status = 'approved')`.as(
          'approved',
        ),
      ])
      .where('purchaseOrders.companyId', '=', session.companyId)
      .orderBy('purchaseOrders.orderDate', 'desc')
      .orderBy('purchaseOrders.id', 'desc')
      .limit(500)
      .execute();
  }

  private async load(db: Db, session: Session, id: string, lock = false) {
    let query = db
      .selectFrom('purchaseOrders')
      .selectAll()
      .where('companyId', '=', session.companyId)
      .where('id', '=', id);
    if (lock) query = query.forUpdate();
    const order = await query.executeTakeFirst();
    if (!order) throw notFound('The purchase order');
    return order;
  }

  /** The order with what suppliers already billed for each line. */
  async get(session: Session, id: string) {
    const order = await this.load(this.db, session, id);
    const [lines, billed] = await Promise.all([this.lines(this.db, id), this.matching.billed(this.db, id)]);
    return { ...order, lines: lines.map((line) => ({ ...line, billed: billed.get(line.position) ?? '0' })) };
  }

  lines(db: Db, orderId: string) {
    return db
      .selectFrom('purchaseOrderLines')
      .select(['position', 'name', 'quantity', 'unitPrice'])
      .where('orderId', '=', orderId)
      .orderBy('position')
      .execute();
  }

  private async saveLines(trx: Trx, companyId: string, orderId: string, lines: Values['lines']) {
    await trx.deleteFrom('purchaseOrderLines').where('orderId', '=', orderId).execute();
    await trx
      .insertInto('purchaseOrderLines')
      .values(lines.map((line, index) => ({ ...line, companyId, orderId, position: index + 1 })))
      .execute();
  }

  private values(session: Session, { lines: _, ...input }: Values) {
    return {
      ...input,
      currency: input.currency ?? LOCAL_CURRENCY[session.country],
      orderDate: input.orderDate ?? localDateTime(session.country, new Date()).date,
    };
  }

  create(session: Session, input: Values) {
    return this.db.transaction().execute(async (trx) => {
      const order = await trx
        .insertInto('purchaseOrders')
        .values({ ...this.values(session, input), companyId: session.companyId, createdBy: session.userId })
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.saveLines(trx, session.companyId, order.id, input.lines);
      await this.record(trx, session, 'purchase_order.created', order.id, null, {
        ...order,
        lines: input.lines,
      });
      return { id: order.id };
    });
  }

  /** An approved invoice was compared with this order, so its lines cannot move any more. */
  update(session: Session, id: string, input: Values) {
    return this.db.transaction().execute(async (trx) => {
      await this.matching.lock(trx, session.companyId);
      const before = await this.load(trx, session, id, true);
      const used = await trx
        .selectFrom('receivedInvoices')
        .select('number')
        .where('orderId', '=', id)
        .where('status', '=', 'approved')
        .limit(1)
        .executeTakeFirst();
      if (used)
        throw conflict(
          `Invoice ${used.number} was approved for this order, so the order cannot change any more.`,
        );
      const lines = await this.lines(trx, id);
      const after = await trx
        .updateTable('purchaseOrders')
        .set(this.values(session, input))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.saveLines(trx, session.companyId, id, input.lines);
      await this.record(
        trx,
        session,
        'purchase_order.changed',
        id,
        { ...before, lines },
        { ...after, lines: input.lines },
      );
      await this.matching.refreshOrder(trx, id);
      return { id };
    });
  }

  setClosed(session: Session, id: string, isClosed: boolean) {
    return this.db.transaction().execute(async (trx) => {
      const before = await this.load(trx, session, id, true);
      const closedAt = isClosed ? (before.closedAt ?? new Date()) : null;
      await trx.updateTable('purchaseOrders').set({ closedAt }).where('id', '=', id).execute();
      await this.record(
        trx,
        session,
        isClosed ? 'purchase_order.closed' : 'purchase_order.opened',
        id,
        { closedAt: before.closedAt },
        { closedAt },
      );
      return { id };
    });
  }

  private record(
    trx: Trx,
    session: Session,
    action: string,
    entityId: string,
    before: object | null,
    after: object,
  ) {
    return this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action,
      entityType: 'purchase_order',
      entityId,
      before,
      after,
    });
  }
}
