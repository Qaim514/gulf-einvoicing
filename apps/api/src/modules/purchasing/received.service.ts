import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { receivedQuery } from '@gulf/contracts';
import {
  type Country,
  dec,
  findSignals,
  inspectSaudiXml,
  type ReadInvoice,
  readInvoiceXml,
  UnreadableInvoice,
} from '@gulf/core';
import { sql } from 'kysely';
import type { z } from 'zod';
import { AppError, conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database, type Db, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { WebhooksService } from '../developer/webhooks.service.js';
import { MatchingService } from './matching.service.js';

interface Owner {
  companyId: string;
  country: Country;
  /** Empty when the provider brought the file. */
  userId: string | null;
}

/** Invoices that suppliers send to the company. The app compares and warns. A person decides. */
@Injectable()
export class ReceivedService {
  constructor(
    private readonly db: Database,
    private readonly matching: MatchingService,
    private readonly audit: AuditService,
    private readonly webhooks: WebhooksService,
  ) {}

  read(xml: string): ReadInvoice {
    try {
      const invoice = readInvoiceXml(xml);
      for (const value of [
        invoice.taxable,
        invoice.tax,
        invoice.total,
        ...invoice.lines.flatMap((line) => [line.quantity, line.unitPrice, line.net]),
      ])
        dec(value);
      return invoice;
    } catch (error) {
      throw new AppError(
        400,
        error instanceof UnreadableInvoice ? error.message : 'An amount in this file is not a number.',
      );
    }
  }

  /** Takes in one file. The same file again changes nothing. */
  take(owner: Owner, source: 'upload' | 'provider', xml: string) {
    const invoice = this.read(xml);
    const sha256 = createHash('sha256').update(xml).digest('hex');
    return this.db.transaction().execute(async (trx) => {
      const company = await trx
        .selectFrom('companies')
        .select(['taxNumber', 'legalName'])
        .where('id', '=', owner.companyId)
        .executeTakeFirstOrThrow();
      const buyerNumber = invoice.buyer?.taxNumber ?? null;
      if (buyerNumber && buyerNumber !== company.taxNumber)
        throw conflict(
          `This invoice is for ${invoice.buyer!.name}, tax number ${buyerNumber}, not for ${company.legalName}.`,
        );
      if (invoice.seller.taxNumber === company.taxNumber)
        throw conflict('Your own company sent this invoice. You can find it under Invoices.');
      // Two files at the same moment could each miss the other, so one company takes them in one by one.
      await this.matching.lock(trx, owner.companyId);
      const known = await trx
        .selectFrom('receivedInvoices')
        .select(['id', 'sha256'])
        .where('companyId', '=', owner.companyId)
        .where('uuid', '=', invoice.uuid.toLowerCase())
        .executeTakeFirst();
      if (known?.sha256 === sha256) return { id: known.id, isNew: false };
      if (known)
        throw conflict('Another file with the same invoice ID came in before. This one was not saved.');

      const supplier = await this.findSupplier(trx, owner, invoice);
      const order = invoice.orderReference
        ? await trx
            .selectFrom('purchaseOrders')
            .select('id')
            .where('companyId', '=', owner.companyId)
            .where('supplierId', '=', supplier.id)
            .where(sql`lower(number)`, '=', invoice.orderReference.toLowerCase())
            .executeTakeFirst()
        : undefined;
      const { id } = await trx
        .insertInto('receivedInvoices')
        .values({
          companyId: owner.companyId,
          supplierId: supplier.id,
          orderId: order?.id ?? null,
          source,
          type: invoice.isCreditNote ? 'credit_note' : 'invoice',
          number: invoice.number,
          uuid: invoice.uuid,
          issueDate: invoice.issueDate,
          dueDate: invoice.dueDate,
          currency: invoice.currency,
          bankAccount: invoice.bankAccount,
          taxableTotal: invoice.taxable,
          taxTotal: invoice.tax,
          grandTotal: invoice.total,
          xml,
          sha256,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (invoice.lines.length > 0)
        await trx
          .insertInto('receivedInvoiceLines')
          .values(
            invoice.lines.map((line, index) => ({
              companyId: owner.companyId,
              receivedId: id,
              position: index + 1,
              name: line.name,
              quantity: line.quantity,
              unitCode: line.unitCode,
              unitPrice: line.unitPrice,
              netAmount: line.net,
              taxRate: line.taxRate,
            })),
          )
          .execute();
      await this.matching.refresh(trx, id);
      await this.warn(trx, owner, id, supplier, invoice, xml);
      await this.audit.record(trx, {
        companyId: owner.companyId,
        userId: owner.userId,
        action: 'received_invoice.arrived',
        entityType: 'received_invoice',
        entityId: id,
        after: { number: invoice.number, supplier: supplier.legalName, total: invoice.total, source },
      });
      await this.webhooks.publish(trx, owner.companyId, 'received_invoice.arrived', {
        receivedInvoice: {
          id,
          number: invoice.number,
          supplier: supplier.legalName,
          total: invoice.total,
          currency: invoice.currency,
        },
      });
      return { id, isNew: true };
    });
  }

  /** A new sender becomes a supplier, but without a bank account. Only an approval saves that. */
  private async findSupplier(trx: Trx, owner: Owner, invoice: ReadInvoice) {
    const { name, taxNumber } = invoice.seller;
    const mine = trx
      .selectFrom('suppliers')
      .select(['id', 'legalName', 'bankAccount'])
      .where('companyId', '=', owner.companyId)
      .where('archivedAt', 'is', null);
    const known = await (
      taxNumber
        ? mine.where('taxNumber', '=', taxNumber)
        : mine.where(sql`lower(legal_name)`, '=', name.toLowerCase())
    ).executeTakeFirst();
    if (known) return known;
    const supplier = await trx
      .insertInto('suppliers')
      .values({ companyId: owner.companyId, legalName: name, taxNumber })
      .returning(['id', 'legalName', 'bankAccount'])
      .executeTakeFirstOrThrow();
    await this.audit.record(trx, {
      companyId: owner.companyId,
      userId: owner.userId,
      action: 'supplier.created',
      entityType: 'supplier',
      entityId: supplier.id,
      after: supplier,
    });
    return supplier;
  }

  private async warn(
    trx: Trx,
    owner: Owner,
    id: string,
    supplier: { id: string; bankAccount: string | null },
    invoice: ReadInvoice,
    xml: string,
  ): Promise<void> {
    const earlier = await trx
      .selectFrom('receivedInvoices')
      .select(['id', 'number', 'issueDate', 'currency', 'grandTotal', 'taxTotal', 'type'])
      .where('supplierId', '=', supplier.id)
      .where('id', '!=', id)
      .where('status', '!=', 'refused')
      .orderBy('receivedAt', 'desc')
      .execute();
    const signals = findSignals({
      country: owner.country,
      invoice,
      earlier: earlier.map((one) => ({
        ...one,
        total: one.grandTotal,
        isCreditNote: one.type === 'credit_note',
        hasTax: Number(one.taxTotal) > 0,
      })),
      bankAccount: supplier.bankAccount,
      isStampValid: owner.country === 'SA' ? this.hasValidStamp(xml) : null,
    });
    if (signals.length === 0) return;
    await trx
      .insertInto('signals')
      .values(
        signals.map(({ otherId, ...signal }) => ({
          ...signal,
          otherId: otherId ?? null,
          companyId: owner.companyId,
          receivedId: id,
        })),
      )
      .execute();
  }

  private hasValidStamp(xml: string): boolean {
    try {
      const file = inspectSaudiXml(xml);
      return file.signatureValid && file.hash === file.stampedHash;
    } catch {
      return false;
    }
  }

  async list(session: Session, query: z.output<typeof receivedQuery>) {
    let rows = this.db
      .selectFrom('receivedInvoices')
      .innerJoin('suppliers', 'suppliers.id', 'receivedInvoices.supplierId')
      .leftJoin('purchaseOrders', 'purchaseOrders.id', 'receivedInvoices.orderId')
      .select([
        'receivedInvoices.id',
        'receivedInvoices.number',
        'receivedInvoices.type',
        'receivedInvoices.status',
        'receivedInvoices.issueDate',
        'receivedInvoices.dueDate',
        'receivedInvoices.currency',
        'receivedInvoices.grandTotal',
        'receivedInvoices.receivedAt',
        'suppliers.legalName as supplierName',
        'purchaseOrders.number as orderNumber',
      ])
      .select([
        sql<number>`jsonb_array_length(differences)`.as('differences'),
        sql<number>`(select count(*)::int from signals where received_id = received_invoices.id and signals.status <> 'fine')`.as(
          'warnings',
        ),
      ])
      .where('receivedInvoices.companyId', '=', session.companyId);
    if (query.status) rows = rows.where('receivedInvoices.status', '=', query.status);
    if (query.search) {
      const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
      rows = rows.where((eb) =>
        eb.or([
          eb('receivedInvoices.number', 'ilike', pattern),
          eb('suppliers.legalName', 'ilike', pattern),
          eb('purchaseOrders.number', 'ilike', pattern),
        ]),
      );
    }
    return rows.orderBy('receivedInvoices.receivedAt', 'desc').limit(500).execute();
  }

  private async load(db: Db, session: Session, id: string) {
    const received = await db
      .selectFrom('receivedInvoices')
      .selectAll()
      .where('companyId', '=', session.companyId)
      .where('id', '=', id)
      .executeTakeFirst();
    if (!received) throw notFound('The received invoice');
    return received;
  }

  async get(session: Session, id: string) {
    const { xml, ...received } = await this.load(this.db, session, id);
    const [lines, supplier, signals, person] = await Promise.all([
      this.db
        .selectFrom('receivedInvoiceLines')
        .selectAll()
        .where('receivedId', '=', id)
        .orderBy('position')
        .execute(),
      this.db
        .selectFrom('suppliers')
        .selectAll()
        .where('id', '=', received.supplierId)
        .executeTakeFirstOrThrow(),
      this.db
        .selectFrom('signals')
        .leftJoin('receivedInvoices as other', 'other.id', 'signals.otherId')
        .leftJoin('users', 'users.id', 'signals.decidedBy')
        .select([
          'signals.id',
          'signals.kind',
          'signals.code',
          'signals.message',
          'signals.status',
          'signals.note',
        ])
        .select([
          'signals.otherId',
          'other.number as otherNumber',
          'users.fullName as person',
          'signals.decidedAt',
        ])
        .where('signals.receivedId', '=', id)
        .orderBy('signals.id')
        .execute(),
      received.decidedBy
        ? this.db
            .selectFrom('users')
            .select('fullName')
            .where('id', '=', received.decidedBy)
            .executeTakeFirst()
        : undefined,
    ]);
    return {
      received: { ...received, person: person?.fullName ?? null },
      file: this.read(xml),
      lines,
      supplier,
      signals,
    };
  }

  async file(session: Session, id: string) {
    const { number, xml } = await this.load(this.db, session, id);
    return { name: `${number.replace(/[^\w.-]+/g, '_')}.xml`, xml };
  }

  /** The invoice, but only while nobody has decided about it. Everyone else waits until this is done. */
  private async waiting(trx: Trx, session: Session, id: string) {
    await this.matching.lock(trx, session.companyId);
    const received = await this.load(trx, session, id);
    if (received.status !== 'waiting') throw conflict(`This invoice is already ${received.status}.`);
    return received;
  }

  chooseOrder(session: Session, id: string, orderId: string | null) {
    return this.db.transaction().execute(async (trx) => {
      const received = await this.waiting(trx, session, id);
      if (orderId) {
        const order = await trx
          .selectFrom('purchaseOrders')
          .select('supplierId')
          .where('companyId', '=', session.companyId)
          .where('id', '=', orderId)
          .executeTakeFirst();
        if (!order) throw notFound('The purchase order');
        if (order.supplierId !== received.supplierId)
          throw conflict('This order belongs to another supplier.');
      }
      await trx.updateTable('receivedInvoices').set({ orderId }).where('id', '=', id).execute();
      await this.matching.refresh(trx, id);
      await this.record(
        trx,
        session,
        'received_invoice.order_chosen',
        id,
        { orderId: received.orderId },
        { orderId },
      );
      return { id };
    });
  }

  approve(session: Session, id: string, note: string | null) {
    return this.db.transaction().execute(async (trx) => {
      const received = await this.waiting(trx, session, id);
      const signals = await trx.selectFrom('signals').select('status').where('receivedId', '=', id).execute();
      if (signals.some((signal) => signal.status === 'problem'))
        throw conflict(
          'Someone marked a warning as a real problem. Refuse this invoice, or change that decision.',
        );
      if (signals.some((signal) => signal.status === 'open'))
        throw conflict('Decide about each warning first.');
      const differences = await this.matching.refresh(trx, id);
      if (differences > 0 && !note)
        throw conflict('This invoice is different from its order. Write why you approve it anyway.');
      await this.decide(trx, session, id, 'approved', note);
      const supplier = await trx
        .selectFrom('suppliers')
        .selectAll()
        .where('id', '=', received.supplierId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (received.bankAccount && received.bankAccount !== supplier.bankAccount) {
        await trx
          .updateTable('suppliers')
          .set({ bankAccount: received.bankAccount, updatedAt: new Date() })
          .where('id', '=', supplier.id)
          .execute();
        await this.audit.record(trx, {
          companyId: session.companyId,
          userId: session.userId,
          action: 'supplier.bank_account_confirmed',
          entityType: 'supplier',
          entityId: supplier.id,
          before: { bankAccount: supplier.bankAccount },
          after: { bankAccount: received.bankAccount, receivedInvoiceId: id },
        });
      }
      if (received.orderId) await this.matching.refreshOrder(trx, received.orderId);
      return { id };
    });
  }

  refuse(session: Session, id: string, note: string | null) {
    if (!note) throw new AppError(400, 'Write why you refuse this invoice, so the supplier can fix it.');
    return this.db.transaction().execute(async (trx) => {
      await this.waiting(trx, session, id);
      await this.decide(trx, session, id, 'refused', note);
      return { id };
    });
  }

  private async decide(
    trx: Trx,
    session: Session,
    id: string,
    status: 'approved' | 'refused',
    note: string | null,
  ) {
    await trx
      .updateTable('receivedInvoices')
      .set({ status, decisionNote: note, decidedBy: session.userId, decidedAt: new Date() })
      .where('id', '=', id)
      .execute();
    await this.record(
      trx,
      session,
      `received_invoice.${status}`,
      id,
      { status: 'waiting' },
      { status, note },
    );
  }

  decideSignal(session: Session, signalId: string, isFine: boolean, note: string) {
    return this.db.transaction().execute(async (trx) => {
      const signal = await trx
        .selectFrom('signals')
        .selectAll()
        .where('companyId', '=', session.companyId)
        .where('id', '=', signalId)
        .executeTakeFirst();
      if (!signal) throw notFound('The warning');
      await this.waiting(trx, session, signal.receivedId);
      if (signal.kind === 'bank' && session.role !== 'owner')
        throw new AppError(403, 'Only an owner can decide about bank details.');
      const status = isFine ? 'fine' : 'problem';
      await trx
        .updateTable('signals')
        .set({ status, note, decidedBy: session.userId, decidedAt: new Date() })
        .where('id', '=', signalId)
        .execute();
      await this.record(
        trx,
        session,
        'received_invoice.warning_decided',
        signal.receivedId,
        { warning: signal.message, status: signal.status },
        { status, note },
      );
      return { id: signal.receivedId };
    });
  }

  private record(
    trx: Trx,
    session: Session,
    action: string,
    entityId: string,
    before: object,
    after: object,
  ) {
    return this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action,
      entityType: 'received_invoice',
      entityId,
      before,
      after,
    });
  }
}
