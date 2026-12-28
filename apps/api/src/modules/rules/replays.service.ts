import type { replayInput } from '@gulf/contracts';
import { type Country, type RuleLevel, rulesFor, runRules } from '@gulf/core';
import { officialRulesFor, type OfficialRuleSet } from '@gulf/validators';
import { Injectable } from '@nestjs/common';
import { type Insertable, sql } from 'kysely';
import type { z } from 'zod';
import { conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database, type Trx } from '../../database/database.js';
import type { ReplayFindings } from '../../database/types.js';
import { AuditService } from '../audit/audit.service.js';
import { ChecksService } from '../invoices/checks.service.js';
import { InvoiceReader } from '../invoices/invoice-reader.js';

interface Found {
  code: string;
  level: RuleLevel;
  message: string;
}
interface StoredFile {
  id: string;
  invoiceId: string;
  xml: Buffer;
  issueDate: string;
}

const BATCH = 20;
/** A worker that stopped loses its claim after this time, and another one goes on. */
const CLAIM_SECONDS = 60;

const sameRules = (one: { code: string; sourceVersion: string }[], other: typeof one): boolean =>
  JSON.stringify(one.map((rule) => [rule.code, rule.sourceVersion])) ===
  JSON.stringify(other.map((rule) => [rule.code, rule.sourceVersion]));

/**
 * Checks invoices that were already sent against another version of the rules, and saves only
 * what that version says differently. It changes no invoice and sends nothing.
 */
@Injectable()
export class ReplaysService {
  constructor(
    private readonly db: Database,
    private readonly checks: ChecksService,
    private readonly reader: InvoiceReader,
    private readonly audit: AuditService,
  ) {}

  /** The newest file of each invoice from these days. */
  private files(companyId: string, from: string, to: string) {
    return this.db
      .selectFrom('documents')
      .innerJoin('invoices', 'invoices.id', 'documents.invoiceId')
      .where('invoices.companyId', '=', companyId)
      .where('invoices.issueDate', '>=', from)
      .where('invoices.issueDate', '<=', to)
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom('documents as newer')
              .select('newer.id')
              .whereRef('newer.invoiceId', '=', 'documents.invoiceId')
              .whereRef('newer.id', '>', 'documents.id'),
          ),
        ),
      );
  }

  async start(session: Session, input: z.output<typeof replayInput>) {
    const rules = officialRulesFor(session.country, input.ruleDate);
    if (!rules) throw conflict('No official rules are known for this day.');
    if (!this.checks.validator.isReady(rules))
      throw conflict('The official rule files are not installed. Run "pnpm rules:fetch" first.');
    const { total } = await this.files(session.companyId, input.from, input.to)
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    return this.db.transaction().execute(async (trx) => {
      const replay = await trx
        .insertInto('replays')
        .values({
          companyId: session.companyId,
          fromDate: input.from,
          toDate: input.to,
          ruleDate: input.ruleDate,
          ruleVersion: `${rules.name} ${rules.version}`,
          total: Number(total),
          createdBy: session.userId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'replay.started',
        entityType: 'replay',
        entityId: replay.id,
        after: { ...input, ruleVersion: replay.ruleVersion, total: replay.total },
      });
      return replay;
    });
  }

  list(session: Session) {
    return this.db
      .selectFrom('replays')
      .selectAll('replays')
      .select((eb) =>
        eb
          .selectFrom('replayFindings')
          .select((count) => count.fn.count<string>('invoiceId').distinct().as('count'))
          .whereRef('replayId', '=', 'replays.id')
          .where('change', '=', 'new')
          .as('changedInvoices'),
      )
      .where('companyId', '=', session.companyId)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .execute();
  }

  async get(session: Session, id: string) {
    const replay = await this.db
      .selectFrom('replays')
      .selectAll()
      .where('companyId', '=', session.companyId)
      .where('id', '=', id)
      .executeTakeFirst();
    if (!replay) throw notFound('This replay');
    const [rules, examples] = await Promise.all([
      this.db
        .selectFrom('replayFindings')
        .select(['ruleCode', 'change', 'level'])
        .select((eb) => [eb.fn.countAll<string>().as('invoices'), eb.fn.min('message').as('message')])
        .where('replayId', '=', id)
        .groupBy(['ruleCode', 'change', 'level'])
        .orderBy('invoices', 'desc')
        .execute(),
      this.db
        .selectFrom('replayFindings')
        .innerJoin('invoices', 'invoices.id', 'replayFindings.invoiceId')
        .select(['replayFindings.ruleCode', 'replayFindings.change', 'invoices.id', 'invoices.number'])
        .where('replayId', '=', id)
        .orderBy('replayFindings.id')
        .limit(200)
        .execute(),
    ]);
    return { ...replay, rules, examples };
  }

  /** Works on the oldest open replay until it is done. Two workers never take the same one. */
  async work(shouldStop: () => boolean = () => false): Promise<void> {
    const claimed = await sql<{ id: string }>`
      update replays set status = 'running', claimed_until = now() + ${CLAIM_SECONDS} * interval '1 second'
      where id = (
        select id from replays
        where status in ('waiting', 'running') and (claimed_until is null or claimed_until < now())
        order by created_at limit 1 for update skip locked
      ) returning id`.execute(this.db);
    const id = claimed.rows[0]?.id;
    if (!id) return;
    try {
      let isDone = false;
      while (!isDone && !shouldStop()) isDone = await this.nextBatch(id);
      // Another worker may go on at once.
      if (!isDone)
        await this.db.updateTable('replays').set({ claimedUntil: null }).where('id', '=', id).execute();
    } catch (error) {
      await this.db
        .updateTable('replays')
        .set({ status: 'failed', error: String(error), finishedAt: new Date(), claimedUntil: null })
        .where('id', '=', id)
        .execute();
      throw error;
    }
  }

  private async nextBatch(id: string): Promise<boolean> {
    const replay = await this.db
      .selectFrom('replays')
      .innerJoin('companies', 'companies.id', 'replays.companyId')
      .selectAll('replays')
      .select('companies.country')
      .where('replays.id', '=', id)
      .executeTakeFirstOrThrow();
    const country = replay.country as Country;
    let query = this.files(replay.companyId, replay.fromDate, replay.toDate)
      .select(['documents.id', 'documents.invoiceId', 'documents.xml', 'invoices.issueDate'])
      .orderBy('documents.id')
      .limit(BATCH);
    if (replay.lastDocumentId) query = query.where('documents.id', '>', replay.lastDocumentId);
    const files = (await query.execute()) as StoredFile[];
    const rows: Insertable<ReplayFindings>[] = [];
    for (const file of files) {
      const [then, now] = await this.bothVersions(replay.companyId, country, file, replay.ruleDate);
      const only = (these: Found[], others: Found[], change: 'new' | 'gone') =>
        [...new Map(these.map((one) => [one.code, one])).values()]
          .filter((one) => !others.some((other) => other.code === one.code))
          .map(({ code, level, message }) => ({
            companyId: replay.companyId,
            replayId: id,
            invoiceId: file.invoiceId,
            change,
            ruleCode: code,
            level,
            message,
          }));
      rows.push(...only(now, then, 'new'), ...only(then, now, 'gone'));
    }
    const isDone = files.length < BATCH;
    await this.db.transaction().execute(async (trx: Trx) => {
      if (rows.length > 0) await trx.insertInto('replayFindings').values(rows).execute();
      await trx
        .updateTable('replays')
        .set((eb) => ({
          checked: eb('checked', '+', files.length),
          lastDocumentId: files.at(-1)?.id ?? replay.lastDocumentId,
          claimedUntil: isDone ? null : sql<Date>`now() + ${CLAIM_SECONDS} * interval '1 second'`,
          ...(isDone ? { status: 'done', finishedAt: new Date() } : {}),
        }))
        .where('id', '=', id)
        .execute();
    });
    return isDone;
  }

  /** What the rules of its own time and the chosen rules say about one file. */
  private async bothVersions(
    companyId: string,
    country: Country,
    file: StoredFile,
    ruleDate: string,
  ): Promise<[Found[], Found[]]> {
    const [then, now]: [Found[], Found[]] = [[], []];
    const ownThen = rulesFor(country, file.issueDate);
    const ownNow = rulesFor(country, ruleDate);
    if (!sameRules(ownThen, ownNow)) {
      const full = await this.reader.load(this.db, { companyId, branchId: null }, file.invoiceId);
      const model = this.reader.toModel(full);
      then.push(...runRules(ownThen, model));
      now.push(...runRules(ownNow, model));
    }
    const officialThen = officialRulesFor(country, file.issueDate);
    const officialNow = officialRulesFor(country, ruleDate);
    if (officialThen?.version !== officialNow?.version) {
      const validate = async (rules: OfficialRuleSet | undefined): Promise<Found[]> => {
        if (!rules) return [];
        // Without this check, a missing file would look like a version that finds nothing.
        if (!this.checks.validator.isReady(rules))
          throw new Error(`The rule files of ${rules.name} ${rules.version} are not installed.`);
        return this.checks.validator.validate(file.xml.toString(), rules);
      };
      then.push(...(await validate(officialThen)));
      now.push(...(await validate(officialNow)));
    }
    return [then, now];
  }
}
