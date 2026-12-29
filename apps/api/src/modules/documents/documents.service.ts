import { createPublicKey } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { type ChainProblem, FIRST_HASH, readInvoiceXml, verifyChain } from '@gulf/core';
import { AppError, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database } from '../../database/database.js';
import { clearedXmlOf } from '../submissions/zatca.client.js';
import { SecretStore } from '../units/secret-store.js';
import { makePdf } from './invoice-pdf.js';

const BATCH = 500;

@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: Database,
    private readonly secrets: SecretStore,
  ) {}

  private async find(session: Session, id: string) {
    let query = this.db
      .selectFrom('documents')
      .innerJoin('invoices', 'invoices.id', 'documents.invoiceId')
      .innerJoin('companies', 'companies.id', 'documents.companyId')
      .select([
        'documents.id',
        'documents.xml',
        'documents.uuid',
        'invoices.number',
        'invoices.type',
        'invoices.status',
        'invoices.buyerType',
        'companies.country',
        'companies.legalNameAr',
      ])
      .where('documents.companyId', '=', session.companyId)
      .where('documents.id', '=', id);
    if (session.branchId) query = query.where('invoices.branchId', '=', session.branchId);
    const document = await query.executeTakeFirst();
    if (!document) throw notFound('The document');
    return document;
  }

  /** The exact bytes that were sent. */
  async xml(session: Session, id: string): Promise<{ name: string; content: Buffer }> {
    const document = await this.find(session, id);
    return { name: `${document.number}-${document.uuid.slice(0, 8)}.xml`, content: document.xml };
  }

  /** The file with ZATCA's own stamp, which the buyer of a cleared invoice must get. */
  async clearedXml(session: Session, id: string): Promise<{ name: string; content: Buffer }> {
    const document = await this.find(session, id);
    const reply = await this.db
      .selectFrom('submissions')
      .select('replyBody')
      .where('documentId', '=', id)
      .where('channel', '=', 'sa_clearance')
      .where('result', 'in', ['accepted', 'accepted_with_warnings'])
      .executeTakeFirst();
    const content = clearedXmlOf(reply?.replyBody ?? null);
    if (!content) throw new AppError(404, 'This document has no cleared file.');
    return { name: `${document.number}-cleared.xml`, content };
  }

  async pdf(session: Session, id: string): Promise<{ name: string; content: Buffer }> {
    const document = await this.find(session, id);
    const notice =
      document.status === 'accepted'
        ? null
        : document.status === 'rejected'
          ? 'Rejected. Do not send this copy to the customer.'
          : 'Not accepted yet. Wait before you send this copy to the customer.';
    const content = await makePdf(readInvoiceXml(document.xml.toString()), {
      country: document.country as 'SA' | 'AE',
      isCreditNote: document.type === 'credit_note',
      isConsumer: document.buyerType === 'consumer',
      sellerNameAr: document.legalNameAr,
      // A Saudi shop gives its receipt at once and reports it later.
      notice: document.buyerType === 'consumer' && document.status === 'issued' ? null : notice,
    });
    return { name: `${document.number}.pdf`, content };
  }

  /** Works every hash in a unit's chain out again, so a changed old file is found. */
  async checkChain(session: Session, unitId: string) {
    const unit = await this.db
      .selectFrom('units')
      .select(['id', 'name', 'lastCounter', 'lastHash', 'mode', 'certificateRef'])
      .where('companyId', '=', session.companyId)
      .where('id', '=', unitId)
      .executeTakeFirst();
    if (!unit) throw notFound('The unit');
    // ZATCA's sandbox gives everyone the same certificate, which does not hold the unit's own key.
    const ownKey =
      unit.mode === 'sandbox'
        ? createPublicKey((await this.secrets.read(unit.certificateRef!)).privateKeyPem)
            .export({ type: 'spki', format: 'pem' })
            .toString()
        : undefined;
    const problems: ChainProblem[] = [];
    let last = { counter: 0, hash: FIRST_HASH };
    let checked = 0;
    for (;;) {
      const rows = await this.db
        .selectFrom('documents')
        .select(['id', 'counter', 'previousHash', 'hash', 'xml'])
        .where('unitId', '=', unitId)
        .where('counter', '>', String(last.counter))
        // Documents made while this runs belong to the next check.
        .where('counter', '<=', unit.lastCounter)
        .orderBy('counter')
        .limit(BATCH)
        .execute();
      if (rows.length === 0) break;
      const result = verifyChain(
        rows.map((row) => ({
          id: row.id,
          counter: Number(row.counter),
          previousHash: row.previousHash!,
          hash: row.hash!,
          xml: row.xml.toString(),
        })),
        last,
        ownKey,
      );
      problems.push(...result.problems);
      checked += result.checked;
      last = result.last;
    }
    if (last.counter !== Number(unit.lastCounter) || last.hash !== unit.lastHash)
      problems.push({
        documentId: '',
        counter: Number(unit.lastCounter),
        message: 'The newest document is missing or changed.',
      });
    return { unit: unit.name, checked, ok: problems.length === 0, problems };
  }
}
