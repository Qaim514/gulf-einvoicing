import { Injectable } from '@nestjs/common';
import { checkInvoice, hasErrors, type InvoiceModel } from '@gulf/core';
import { officialRulesFor, OfficialValidator } from '@gulf/validators';
import type { Session } from '../../common/session.js';
import { Config } from '../../config/config.js';
import { Database, type Db } from '../../database/database.js';
import { DocumentBuilder } from '../documents/document-builder.js';
import { UnitsService } from '../units/units.service.js';
import { type FullInvoice, InvoiceReader } from './invoice-reader.js';

export interface CheckFinding {
  source: 'app' | 'zatca_tool' | 'pint_ae';
  ruleVersion: string;
  code: string;
  level: 'error' | 'warning';
  field: string;
  message: string;
}
export interface CheckResult {
  ok: boolean;
  findings: CheckFinding[];
  /** False when the official rule files are not installed or are switched off. */
  officialRulesRan: boolean;
}

@Injectable()
export class ChecksService {
  private readonly validator: OfficialValidator;

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly reader: InvoiceReader,
    private readonly units: UnitsService,
    private readonly builder: DocumentBuilder,
  ) {
    this.validator = new OfficialValidator(config.RULES_DIR);
  }

  /** Our own rules, with plain messages. */
  runAppRules(model: InvoiceModel): CheckFinding[] {
    return checkInvoice(model).map((finding) => ({ ...finding, source: 'app' as const }));
  }

  /** The official rule files, run on a file that is built only for this check. */
  private async runOfficialRules(model: InvoiceModel, companyId: string): Promise<CheckFinding[] | null> {
    const rules = officialRulesFor(model.country, model.issueDate);
    if (!this.config.OFFICIAL_CHECKS || !rules || !this.validator.isReady(rules)) return null;
    const unit = model.country === 'SA' ? await this.units.pick(this.db, companyId) : null;
    const { xml } = await this.builder.build({ ...model, number: model.number ?? 'PREVIEW' }, unit);
    const findings = await this.validator.validate(xml.toString(), rules);
    return findings.map((finding) => ({
      ...finding,
      source: model.country === 'SA' ? ('zatca_tool' as const) : ('pint_ae' as const),
      ruleVersion: rules.version,
    }));
  }

  /** Returns every mistake, not only the first one, and saves the list with the invoice. */
  async check(session: Session, id: string): Promise<{ result: CheckResult; full: FullInvoice }> {
    const full = await this.reader.load(this.db, session.companyId, id);
    const model = this.reader.toModel(full);
    const findings = this.runAppRules(model);
    // Our messages are easier to read, so the official files only run when ours pass.
    const official = hasErrors(findings) ? null : await this.runOfficialRules(model, session.companyId);
    if (official) findings.push(...official);
    await this.save(this.db, session.companyId, id, findings);
    return { result: { ok: !hasErrors(findings), findings, officialRulesRan: official !== null }, full };
  }

  private save(db: Database, companyId: string, invoiceId: string, findings: CheckFinding[]): Promise<void> {
    return db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('ruleResults')
        .where('invoiceId', '=', invoiceId)
        .where('documentId', 'is', null)
        .execute();
      await insertFindings(trx, { companyId, invoiceId, documentId: null }, findings);
    });
  }
}

export async function insertFindings(
  db: Db,
  owner: { companyId: string; invoiceId: string; documentId: string | null },
  findings: (Omit<CheckFinding, 'source'> & { source: string })[],
): Promise<void> {
  if (findings.length === 0) return;
  await db
    .insertInto('ruleResults')
    .values(
      findings.map(({ source, ruleVersion, code, level, field, message }) => ({
        ...owner,
        source,
        ruleVersion,
        ruleCode: code,
        level,
        field,
        message,
      })),
    )
    .execute();
}
