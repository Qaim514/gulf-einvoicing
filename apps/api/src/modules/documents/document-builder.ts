import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { buildSaudiXml, buildUaeXml, type InvoiceModel, signSaudiXml } from '@gulf/core';
import { AppError } from '../../common/errors.js';
import type { DocumentFormat } from '../../database/types.js';
import { SecretStore } from '../units/secret-store.js';

export interface UnitState {
  id: string;
  lastCounter: string;
  lastHash: string;
  certificateRef: string | null;
  certificateExpiresAt: Date | null;
}
export interface BuiltDocument {
  format: DocumentFormat;
  uuid: string;
  unitId: string | null;
  counter: number | null;
  previousHash: string | null;
  hash: string | null;
  xml: Buffer;
}

/** Turns an invoice into the official file. A Saudi file also takes the next place in its unit's chain. */
@Injectable()
export class DocumentBuilder {
  constructor(private readonly secrets: SecretStore) {}

  async build(invoice: InvoiceModel, unit: UnitState | null): Promise<BuiltDocument> {
    const uuid = randomUUID();
    if (invoice.country === 'AE') {
      const xml = Buffer.from(buildUaeXml({ ...invoice, uuid }));
      return { format: 'AE_PINT', uuid, unitId: null, counter: null, previousHash: null, hash: null, xml };
    }
    if (!unit?.certificateRef) throw new AppError(409, 'This company has no Saudi unit with a certificate.');
    if (unit.certificateExpiresAt && unit.certificateExpiresAt < new Date())
      throw new AppError(
        409,
        'The certificate of this unit has expired. Get a new one in the company settings.',
      );
    const counter = Number(unit.lastCounter) + 1;
    const model = { ...invoice, uuid, counter, previousHash: unit.lastHash };
    const signed = signSaudiXml(buildSaudiXml(model), model, await this.secrets.read(unit.certificateRef));
    return {
      format: 'SA_UBL',
      uuid,
      unitId: unit.id,
      counter,
      previousHash: unit.lastHash,
      hash: signed.hash,
      xml: Buffer.from(signed.xml),
    };
  }
}
