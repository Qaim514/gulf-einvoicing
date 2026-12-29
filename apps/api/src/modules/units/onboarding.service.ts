import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { sandboxUnitInput } from '@gulf/contracts';
import {
  buildSaudiXml,
  calculate,
  FIRST_HASH,
  type InvoiceModel,
  localDateTime,
  type Party,
  readCertificate,
  signSaudiXml,
} from '@gulf/core';
import type { z } from 'zod';
import { AppError, conflict } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Config } from '../../config/config.js';
import { Database } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import { BranchesService } from '../companies/branches.service.js';
import { sellerOf } from '../invoices/invoice-reader.js';
import { ZatcaClient, type ZatcaLogin } from '../submissions/zatca.client.js';
import { createCsr } from './keys.js';
import { SecretStore } from './secret-store.js';

interface Issued {
  binarySecurityToken: string;
  secret: string;
  requestID: string | number;
}

/**
 * Gets a certificate from ZATCA's sandbox in the three steps of its manual: a first
 * certificate for tests, sample invoices that must pass, then the certificate for real use.
 */
@Injectable()
export class OnboardingService {
  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly secrets: SecretStore,
    private readonly branches: BranchesService,
    private readonly audit: AuditService,
  ) {}

  async addSandboxUnit(session: Session, input: z.output<typeof sandboxUnitInput>) {
    if (session.country !== 'SA') throw conflict('Only a Saudi company has units.');
    if (session.isTest) throw conflict('A test company never connects to ZATCA. Use the real company.');
    const company = await this.db
      .selectFrom('companies')
      .selectAll()
      .where('id', '=', session.companyId)
      .executeTakeFirstOrThrow();
    const taken = await this.db
      .selectFrom('units')
      .select('id')
      .where('companyId', '=', session.companyId)
      .where('name', '=', input.name)
      .executeTakeFirst();
    if (taken) throw conflict('You already have a unit with this name.');
    const branch = await this.db
      .selectFrom('branches')
      .selectAll()
      .where('id', '=', await this.branches.choose(this.db, session, input.branchId))
      .executeTakeFirstOrThrow();
    const seller = sellerOf(company, branch);

    const { privateKeyPem, csrPem } = await createCsr({
      legalName: company.legalName,
      taxNumber: company.taxNumber,
      unitName: input.name,
      unitId: randomUUID(),
      address: [seller.buildingNumber, seller.street, seller.city].filter(Boolean).join(' '),
    });
    const first = await this.ask('/compliance', { csr: Buffer.from(csrPem).toString('base64') }, undefined, {
      otp: input.otp,
    });
    await this.sendSamples(first, privateKeyPem, seller);
    const final = await this.ask(
      '/production/csids',
      { compliance_request_id: String(first.requestID) },
      this.login(first),
    );

    const certificatePem = this.certificate(final);
    const { taxNumber, expiresAt } = readCertificate(certificatePem);
    // The sandbox gives everyone the same certificate, and then refuses the invoices of all others.
    if (taxNumber && taxNumber !== company.taxNumber)
      throw conflict(
        `ZATCA's sandbox only takes invoices from the tax number ${taxNumber}. Register a practice company with that number and connect it.`,
      );
    const certificateRef = await this.secrets.save({
      privateKeyPem,
      certificatePem,
      apiUser: final.binarySecurityToken,
      apiPassword: final.secret,
    });
    return this.db.transaction().execute(async (trx) => {
      const unit = await trx
        .insertInto('units')
        .values({
          companyId: session.companyId,
          branchId: branch.id,
          name: input.name,
          mode: 'sandbox',
          certificateRef,
          certificateExpiresAt: expiresAt,
        })
        .returning(['id', 'branchId', 'name', 'mode', 'lastCounter', 'certificateExpiresAt'])
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'unit.connected',
        entityType: 'unit',
        entityId: unit.id,
        after: { name: unit.name, mode: unit.mode },
      });
      return unit;
    });
  }

  private login = (issued: Issued): ZatcaLogin => ({
    user: issued.binarySecurityToken,
    password: issued.secret,
  });
  /** The token is the certificate body, encoded in base64 once more. */
  private certificate(issued: Issued): string {
    const body = Buffer.from(issued.binarySecurityToken, 'base64').toString();
    return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`;
  }

  private async post(path: string, body: object, login?: ZatcaLogin, headers?: Record<string, string>) {
    try {
      return await new ZatcaClient(this.config.ZATCA_SANDBOX_URL, this.config.SEND_TIMEOUT_MS, login).post(
        path,
        body,
        headers,
      );
    } catch (error) {
      throw new AppError(502, `ZATCA's sandbox does not answer. Try again later. ${String(error)}`);
    }
  }

  private async ask(
    path: string,
    body: object,
    login?: ZatcaLogin,
    headers?: Record<string, string>,
  ): Promise<Issued> {
    const { status, json, reply } = await this.post(path, body, login, headers);
    if (status === 200 && json?.binarySecurityToken && json.secret) return json as Issued;
    throw new AppError(502, `ZATCA's sandbox gave no certificate (${status}). ${reply.slice(0, 300)}`);
  }

  /** One invoice and one credit note for a business, and the same for a consumer. */
  private async sendSamples(first: Issued, privateKeyPem: string, seller: Party): Promise<void> {
    const now = localDateTime('SA', new Date());
    const work = calculate([
      {
        kind: 'service',
        name: 'Sample',
        unitCode: 'H87',
        quantity: '1',
        unitPrice: '100',
        discountAmount: '0',
        taxCategory: 'S',
        taxRate: '15.00',
      },
    ]);
    let previousHash = FIRST_HASH;
    let counter = 0;
    for (const buyerType of ['business', 'consumer'] as const)
      for (const type of ['invoice', 'credit_note'] as const) {
        counter += 1;
        const model: InvoiceModel = {
          country: 'SA',
          type,
          buyerType,
          number: `SAMPLE-${counter}`,
          uuid: randomUUID(),
          issueDate: now.date,
          issueTime: now.time,
          supplyDate: now.date,
          currency: 'SAR',
          exchangeRate: '1',
          paymentMeansCode: '10',
          seller,
          buyer:
            buyerType === 'business'
              ? // The sandbox gives sellers the number 399999999900003, and nobody may invoice themselves.
                { ...seller, legalName: 'Sample buyer', taxNumber: '399999999800003' }
              : null,
          ...(type === 'credit_note'
            ? { originalNumber: `SAMPLE-${counter - 1}`, originalIssueDate: now.date, creditReason: 'Sample' }
            : {}),
          lines: work.lines,
          totals: work.totals,
          counter,
          previousHash,
        };
        const signed = signSaudiXml(buildSaudiXml(model), model, {
          privateKeyPem,
          certificatePem: this.certificate(first),
        });
        previousHash = signed.hash;
        const { status, reply } = await this.post(
          '/compliance/invoices',
          { invoiceHash: signed.hash, uuid: model.uuid, invoice: Buffer.from(signed.xml).toString('base64') },
          this.login(first),
        );
        if (status !== 200 && status !== 202)
          throw new AppError(
            502,
            `ZATCA's sandbox refused the sample ${type.replace('_', ' ')} for a ${buyerType} (${status}). ${reply.slice(0, 500)}`,
          );
      }
  }
}
