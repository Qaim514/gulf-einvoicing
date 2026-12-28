import { Injectable } from '@nestjs/common';
import { matchOrder } from '@gulf/core';
import { sql } from 'kysely';
import type { Db, Trx } from '../../database/database.js';

/** Compares invoices from suppliers with the purchase orders. */
@Injectable()
export class MatchingService {
  /**
   * One change at a time for the received invoices of a company. A decision also changes other
   * invoices of the same order, and two of them would otherwise wait for each other for ever.
   */
  async lock(trx: Trx, companyId: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`received:${companyId}`}, 0))`.execute(trx);
  }

  /** What approved invoices already billed for each line of an order. Credit notes give some back. */
  async billed(db: Db, orderId: string): Promise<Map<number, string>> {
    const rows = await db
      .selectFrom('receivedInvoiceLines')
      .innerJoin('receivedInvoices', 'receivedInvoices.id', 'receivedInvoiceLines.receivedId')
      .select('receivedInvoiceLines.orderLine')
      .select(sql<string>`sum(case type when 'invoice' then quantity else -quantity end)`.as('quantity'))
      .where('receivedInvoices.orderId', '=', orderId)
      .where('receivedInvoices.status', '=', 'approved')
      .where('receivedInvoiceLines.orderLine', 'is not', null)
      .groupBy('receivedInvoiceLines.orderLine')
      .execute();
    return new Map(rows.map((row) => [row.orderLine!, row.quantity]));
  }

  /** Works out the differences of one waiting invoice again and saves them with it. */
  async refresh(trx: Trx, receivedId: string): Promise<number> {
    const received = await trx
      .selectFrom('receivedInvoices')
      .select(['id', 'type', 'currency', 'orderId'])
      .where('id', '=', receivedId)
      .executeTakeFirstOrThrow();
    if (!received.orderId) {
      const difference = {
        kind: 'no_order',
        item: null,
        ours: null,
        theirs: null,
        message: 'No purchase order was found for this invoice. Choose one, or say why there is none.',
      };
      await this.save(trx, receivedId, [difference], []);
      return 1;
    }
    const [order, orderLines, lines, billed] = await Promise.all([
      trx
        .selectFrom('purchaseOrders')
        .select('currency')
        .where('id', '=', received.orderId)
        .executeTakeFirstOrThrow(),
      trx
        .selectFrom('purchaseOrderLines')
        .selectAll()
        .where('orderId', '=', received.orderId)
        .orderBy('position')
        .execute(),
      trx
        .selectFrom('receivedInvoiceLines')
        .selectAll()
        .where('receivedId', '=', receivedId)
        .orderBy('position')
        .execute(),
      this.billed(trx, received.orderId),
    ]);
    const match = matchOrder(
      { currency: order.currency, lines: orderLines },
      {
        currency: received.currency,
        isCreditNote: received.type === 'credit_note',
        lines: lines.map((line) => ({ name: line.name, quantity: line.quantity, net: line.netAmount })),
      },
      billed,
    );
    await this.save(trx, receivedId, match.differences, match.orderLines);
    return match.differences.length;
  }

  private async save(trx: Trx, receivedId: string, differences: object[], orderLines: (number | null)[]) {
    await trx
      .updateTable('receivedInvoices')
      .set({ differences: JSON.stringify(differences) })
      .where('id', '=', receivedId)
      .execute();
    await sql`
      update received_invoice_lines set order_line = (${JSON.stringify(orderLines)}::jsonb ->> (position - 1))::int
      where received_id = ${receivedId}`.execute(trx);
  }

  /** After a decision or a change of the order, the other waiting invoices can have other differences. */
  async refreshOrder(trx: Trx, orderId: string): Promise<void> {
    const waiting = await trx
      .selectFrom('receivedInvoices')
      .select('id')
      .where('orderId', '=', orderId)
      .where('status', '=', 'waiting')
      .orderBy('receivedAt')
      .execute();
    for (const { id } of waiting) await this.refresh(trx, id);
  }
}
