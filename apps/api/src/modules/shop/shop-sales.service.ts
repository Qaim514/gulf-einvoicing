import { Injectable } from '@nestjs/common';
import type { ShopState } from '@gulf/contracts';
import {
  calculate,
  inspectSaudiXml,
  type LineInput,
  type ReadInvoice,
  readCertificate,
  readInvoiceXml,
  sendDeadline,
  type TaxCategory,
  UnreadableInvoice,
} from '@gulf/core';
import type { Selectable } from 'kysely';
import { Database, type Trx } from '../../database/database.js';
import type { Units } from '../../database/types.js';
import { AuditService } from '../audit/audit.service.js';
import { WebhooksService } from '../developer/webhooks.service.js';
import { sellerOf } from '../invoices/invoice-reader.js';
import { SendQueue } from '../submissions/send-queue.js';
import { type Device, ShopDevicesService } from './shop-devices.service.js';

/** The clock of a shop computer may be a little ahead of ours. */
const CLOCK_MINUTES = 10;

/** Why an invoice of a shop computer cannot be taken in. */
class Refused extends Error {}

/**
 * Takes in what a shop computer sold without internet. The signed file is already with the
 * customer, so nothing in it can change here. The server reads it, proves that it is real and
 * the next one in the chain, and puts it in the normal line to the authority.
 */
@Injectable()
export class ShopSalesService {
  constructor(
    private readonly db: Database,
    private readonly devices: ShopDevicesService,
    private readonly queue: SendQueue,
    private readonly audit: AuditService,
    private readonly webhooks: WebhooksService,
  ) {}

  /** Takes the files one by one and stops at the first problem. Sending the same ones again is safe. */
  async take(device: Device, files: string[]): Promise<ShopState> {
    let problem: string | null = null;
    let newest: string | null = null;
    try {
      for (const file of files)
        newest = (await this.db.transaction().execute((trx) => this.takeOne(trx, device, file))) ?? newest;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      problem = error.message;
    }
    if (files.length > 0)
      await this.db.updateTable('shopDevices').set({ problem }).where('id', '=', device.id).execute();
    if (newest) await this.queue.wake(newest);
    return this.devices.state(device);
  }

  /** Returns the new document, or nothing when this file is already here. */
  private async takeOne(trx: Trx, device: Device, xml: string): Promise<string | null> {
    const unit = await trx
      .selectFrom('units')
      .selectAll()
      .where('id', '=', device.unitId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const { file, invoice } = this.read(xml);
    const last = Number(unit.lastCounter);
    if (file.counter <= last) {
      const saved = await trx
        .selectFrom('documents')
        .select('hash')
        .where('unitId', '=', unit.id)
        .where('counter', '=', String(file.counter))
        .executeTakeFirst();
      if (saved?.hash === file.hash) return null;
      throw new Refused(
        `Invoice ${invoice.number} is different from the one we already have with this number. Is there a copy of this shop computer?`,
      );
    }
    this.checkChain(device, unit, file, invoice);

    const lines: LineInput[] = invoice.lines.map((line) => ({
      kind: 'goods', // A Saudi file does not say it, and no Saudi rule needs it.
      name: line.name,
      unitCode: line.unitCode,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: line.discount,
      taxCategory: line.taxCategory as TaxCategory,
      taxRate: line.taxRate ?? '0.00',
      taxReasonCode: line.taxReasonCode,
    }));
    const work = calculate(lines);
    const { taxableTotal, taxTotal, grandTotal } = work.totals;
    if (taxableTotal !== invoice.taxable || taxTotal !== invoice.tax || grandTotal !== invoice.total)
      throw new Refused(`The amounts of invoice ${invoice.number} do not add up.`);

    const issuedAt = new Date(`${invoice.issueDate}T${invoice.issueTime}+03:00`);
    if (issuedAt.getTime() > Date.now() + CLOCK_MINUTES * 60_000)
      throw new Refused(
        'The clock of the shop computer is ahead. Correct it, and the invoices follow later.',
      );
    if (device.stoppedAt && issuedAt > device.stoppedAt)
      throw new Refused(`Invoice ${invoice.number} was made after this shop computer was stopped.`);

    const company = await trx
      .selectFrom('companies')
      .selectAll()
      .where('id', '=', device.companyId)
      .executeTakeFirstOrThrow();
    if (invoice.seller.taxNumber !== company.taxNumber)
      throw new Refused(`Invoice ${invoice.number} has the tax number of another company.`);
    const branch = await trx
      .selectFrom('branches')
      .selectAll()
      .where('id', '=', device.branchId)
      .executeTakeFirstOrThrow();
    const row = await trx
      .insertInto('invoices')
      .values({
        companyId: device.companyId,
        branchId: device.branchId,
        createdBy: device.createdBy,
        buyerType: 'consumer',
        currency: 'SAR',
        paymentMeansCode: invoice.paymentMeansCode,
        ...work.totals,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('invoiceLines')
      .values(
        work.lines.map((line, index) => ({
          ...line,
          companyId: device.companyId,
          invoiceId: row.id,
          position: index + 1,
        })),
      )
      .execute();
    // The database locks the lines of an issued invoice, so this comes after them.
    await trx
      .updateTable('invoices')
      .set({
        status: 'issued',
        number: invoice.number,
        issueDate: invoice.issueDate,
        supplyDate: invoice.issueDate,
        issuedAt,
        sellerSnapshot: JSON.stringify({ ...sellerOf(company, branch), legalName: invoice.seller.name }),
        sendDeadlineAt: sendDeadline(
          { country: 'SA', buyerType: 'consumer', supplyDate: invoice.issueDate },
          issuedAt,
        ),
        updatedAt: new Date(),
      })
      .where('id', '=', row.id)
      .execute();
    const document = await trx
      .insertInto('documents')
      .values({
        companyId: device.companyId,
        invoiceId: row.id,
        format: 'SA_UBL',
        uuid: invoice.uuid,
        unitId: unit.id,
        counter: file.counter,
        previousHash: unit.lastHash,
        hash: file.hash,
        xml: Buffer.from(xml),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .updateTable('units')
      .set({ lastCounter: file.counter, lastHash: file.hash })
      .where('id', '=', unit.id)
      .execute();
    await trx
      .insertInto('submissions')
      .values({
        companyId: device.companyId,
        documentId: document.id,
        unitId: unit.id,
        counter: file.counter,
        tryNumber: 1,
        channel: 'sa_reporting',
      })
      .execute();
    await this.audit.record(trx, {
      companyId: device.companyId,
      userId: null,
      action: 'invoice.taken_from_shop',
      entityType: 'invoice',
      entityId: row.id,
      after: { number: invoice.number, shop: device.name, counter: file.counter },
    });
    await this.webhooks.publish(trx, device.companyId, 'invoice.issued', {
      invoice: {
        id: row.id,
        number: invoice.number,
        status: 'issued',
        type: 'invoice',
        grandTotal,
        currency: 'SAR',
        uuid: invoice.uuid,
      },
      problems: [],
    });
    return document.id;
  }

  private read(xml: string) {
    try {
      const invoice = readInvoiceXml(xml);
      const { counter, ...file } = inspectSaudiXml(xml);
      if (!counter) throw new UnreadableInvoice('This invoice has no counter.');
      return { invoice, file: { ...file, counter } };
    } catch (error) {
      if (error instanceof UnreadableInvoice) throw new Refused(error.message);
      throw error;
    }
  }

  private checkChain(
    device: Device,
    unit: Selectable<Units>,
    file: ReturnType<typeof inspectSaudiXml> & { counter: number },
    invoice: ReadInvoice,
  ): void {
    const next = Number(unit.lastCounter) + 1;
    if (file.counter !== next)
      throw new Refused(`Invoice ${device.numberPrefix}${String(next).padStart(6, '0')} is missing.`);
    if (file.certificate !== readCertificate(device.certificate).body)
      throw new Refused(`Invoice ${invoice.number} was signed by another computer.`);
    if (!file.signatureValid || file.hash !== file.stampedHash)
      throw new Refused(`Invoice ${invoice.number} was changed after it was signed.`);
    if (file.previousHash !== unit.lastHash)
      throw new Refused(`Invoice ${invoice.number} does not point to the one before it.`);
    if (!file.isConsumer || invoice.isCreditNote || invoice.currency !== 'SAR')
      throw new Refused(`Invoice ${invoice.number} is not a consumer invoice in SAR.`);
    if (invoice.number !== device.numberPrefix + String(next).padStart(6, '0'))
      throw new Refused(`Invoice ${invoice.number} has a number of another series.`);
  }
}
