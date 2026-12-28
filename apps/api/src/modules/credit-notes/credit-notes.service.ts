import { Injectable } from '@nestjs/common';
import type { creditNoteInput } from '@gulf/contracts';
import { dec, money } from '@gulf/core';
import type { z } from 'zod';
import { AppError, conflict } from '../../common/errors.js';
import { RequestKeys } from '../../common/request-keys.js';
import type { Session } from '../../common/session.js';
import { Database } from '../../database/database.js';
import { InvoiceReader } from '../invoices/invoice-reader.js';
import { InvoicesService } from '../invoices/invoices.service.js';

@Injectable()
export class CreditNotesService {
  constructor(
    private readonly db: Database,
    private readonly keys: RequestKeys,
    private readonly reader: InvoiceReader,
    private readonly invoices: InvoicesService,
  ) {}

  /** Starts a credit note as a draft. The issue step checks the total against the original again. */
  create(
    session: Session,
    originalId: string,
    input: z.output<typeof creditNoteInput>,
    key?: string,
  ): Promise<{ id: string }> {
    const request = {
      companyId: session.companyId,
      action: 'credit_notes.create',
      key,
      content: { originalId, input },
    };
    return this.db.transaction().execute((trx) =>
      this.keys.once(trx, request, async () => {
        const { invoice: original, lines } = await this.reader.load(trx, session, originalId);
        if (original.type !== 'invoice')
          throw conflict('You can only correct an invoice, not a credit note.');
        if (original.status !== 'accepted')
          throw conflict(
            'You can correct an invoice after it is accepted. Change a draft or a rejected invoice directly.',
          );
        const wanted =
          input.lines ?? lines.map((line) => ({ position: line.position, quantity: line.quantity }));
        const credited = wanted.map(({ position, quantity }) => {
          const line = lines.find((one) => one.position === position);
          if (!line) throw new AppError(400, `The invoice has no line ${position}.`);
          if (dec(quantity).lte(0) || dec(quantity).gt(line.quantity))
            throw new AppError(
              400,
              `Line ${position}: enter a quantity between 0 and ${dec(line.quantity).toFixed()}.`,
            );
          return {
            productId: line.productId,
            kind: line.kind,
            name: line.name,
            description: line.description,
            unitCode: line.unitCode,
            classificationCode: line.classificationCode,
            quantity,
            unitPrice: line.unitPrice,
            // A part of the quantity gets the same part of the discount.
            discountAmount: money(dec(line.discountAmount).times(quantity).div(line.quantity)),
            taxCategory: line.taxCategory,
            taxReasonCode: line.taxReasonCode,
          };
        });
        const { id } = await this.invoices.insertDraft(
          trx,
          session,
          {
            branchId: original.branchId,
            customerId: original.customerId,
            buyerType: original.buyerType,
            currency: original.currency,
            exchangeRate: original.exchangeRate,
            supplyDate: original.supplyDate, // Keeps the tax rate of the original.
            dueDate: null,
            paymentMeansCode: original.paymentMeansCode,
            transactionType: original.transactionType,
            note: null,
            orderReference: original.orderReference,
            lines: credited,
          },
          { originalInvoiceId: original.id, creditReason: input.reason, creditReasonCode: input.reasonCode },
        );
        return { id };
      }),
    );
  }
}
