import { Injectable } from '@nestjs/common';
import { customerInput, invoiceInput, type LineFields, type linkInput } from '@gulf/contracts';
import { dec, LOCAL_CURRENCY } from '@gulf/core';
import { type Selectable, sql } from 'kysely';
import type { z } from 'zod';
import { AppError, conflict, notFound } from '../../common/errors.js';
import { RefusedAddress } from '../../common/safe-http.js';
import type { Session } from '../../common/session.js';
import { Config } from '../../config/config.js';
import { Database, type Trx } from '../../database/database.js';
import type { Links, Products } from '../../database/types.js';
import { AuditService } from '../audit/audit.service.js';
import { BranchesService } from '../companies/branches.service.js';
import { CustomersService } from '../customers/customers.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { SecretStore } from '../units/secret-store.js';
import { OdooSource } from './odoo.source.js';
import { ShopifySource } from './shopify.source.js';
import {
  priceOf,
  type Source,
  type SourceCustomer,
  SourceError,
  type SourceInvoice,
  type SourceLine,
} from './source.js';

type Link = Selectable<Links>;
type LinkFields = z.output<typeof linkInput>;
type Secret = { apiKey: string } | { clientId: string; clientSecret: string };

/** More than this waits for the next run, so one request never takes too long. */
const INVOICES_AT_ONCE = 200;
/** A run that takes longer than this was stopped in the middle. */
const LONGEST_RUN = '10 minutes';
const TIMEOUT_MS = 20_000;
/** The other system can show a change a little later than the time that it gives it. */
const OVERLAP_MS = 10 * 60_000;

export interface RunAnswer {
  created: number;
  /** Drafts and skipped invoices that a person should look at. */
  toCheck: { number: string; invoiceId: string | null; message: string }[];
  hasMore: boolean;
}

/**
 * Brings invoices of other systems in as drafts. It sends nothing: a person looks at them first.
 * Every amount is worked out again here and compared with the other system.
 */
@Injectable()
export class LinksService {
  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly secrets: SecretStore,
    private readonly branches: BranchesService,
    private readonly customers: CustomersService,
    private readonly invoices: InvoicesService,
    private readonly audit: AuditService,
  ) {}

  list(session: Session) {
    return this.db
      .selectFrom('links')
      .innerJoin('branches', 'branches.id', 'links.branchId')
      .select(['links.id', 'links.system', 'links.address', 'links.databaseName', 'links.importFrom'])
      .select(['links.lastRunAt', 'links.lastProblem', 'branches.name as branchName'])
      .select(
        sql<number>`(select count(*)::int from link_items where link_id = links.id and state <> 'skipped')`.as(
          'imported',
        ),
      )
      .where('links.companyId', '=', session.companyId)
      .where('links.removedAt', 'is', null)
      .orderBy('links.createdAt')
      .execute();
  }

  async items(session: Session, id: string) {
    await this.find(session, id);
    return this.db
      .selectFrom('linkItems')
      .leftJoin('invoices', 'invoices.id', 'linkItems.invoiceId')
      .select(['linkItems.id', 'linkItems.number', 'linkItems.state', 'linkItems.message'])
      .select(['linkItems.invoiceId', 'linkItems.updatedAt', 'invoices.number as invoiceNumber'])
      .select('invoices.status')
      .where('linkItems.linkId', '=', id)
      .orderBy('linkItems.updatedAt', 'desc')
      .orderBy('linkItems.id', 'desc')
      .limit(100)
      .execute();
  }

  private async find(session: Session, id: string): Promise<Link> {
    const link = await this.db
      .selectFrom('links')
      .selectAll()
      .where('companyId', '=', session.companyId)
      .where('id', '=', id)
      .where('removedAt', 'is', null)
      .executeTakeFirst();
    if (!link) throw notFound('The link');
    return link;
  }

  /** Tries the address and the key first, so a link that cannot work is never saved. */
  async create(session: Session, input: LinkFields) {
    const address = this.addressOf(input);
    const databaseName = input.system === 'odoo' ? (input.databaseName ?? '') : '';
    const secret: Secret =
      input.system === 'odoo'
        ? { apiKey: input.apiKey }
        : { clientId: input.clientId, clientSecret: input.clientSecret };
    await this.talk(() => this.sourceOf({ system: input.system, address, databaseName }, secret).test());
    const secretRef = await this.secrets.save(secret);
    return this.db.transaction().execute(async (trx) => {
      const settings = {
        branchId: await this.branches.choose(trx, session, input.branchId),
        paymentMeansCode: input.paymentMeansCode,
        importFrom: input.importFrom,
        secretRef,
      };
      const row = await trx
        .insertInto('links')
        .values({
          ...settings,
          companyId: session.companyId,
          system: input.system,
          address,
          databaseName,
          createdBy: session.userId,
        })
        .onConflict((conflict) =>
          conflict
            .columns(['companyId', 'system', 'address', 'databaseName'])
            // An earlier first day must look at older invoices again.
            .doUpdateSet({ ...settings, removedAt: null, cursor: null, lastProblem: null })
            .where('links.removedAt', 'is not', null),
        )
        .returning(['id', 'system', 'address'])
        .executeTakeFirst();
      if (!row) throw conflict('This system is already connected.');
      // Whatever stopped these may be different now.
      await trx.deleteFrom('linkItems').where('linkId', '=', row.id).where('state', '=', 'skipped').execute();
      await this.record(trx, session, 'link.created', row.id, { system: row.system, address });
      return row;
    });
  }

  private addressOf(input: LinkFields): string {
    const refuse = (message: string) =>
      new AppError(400, message, { problems: [{ field: 'address', message }] });
    const typed = input.address.replace(/\/+$/, '');
    let url: URL;
    try {
      url = new URL(/^https?:\/\//.test(typed) ? typed : `https://${typed}`);
    } catch {
      throw refuse('Enter a full address, for example https://company.odoo.com.');
    }
    if (url.protocol === 'http:' && !this.config.ALLOW_LOCAL_LINKS)
      throw refuse('Use an address that starts with https://.');
    // The secret goes to this address, so it must be Shopify's own.
    if (
      input.system === 'shopify' &&
      !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(url.hostname) &&
      !this.config.ALLOW_LOCAL_LINKS
    )
      throw refuse('Enter the address that ends with .myshopify.com.');
    return url.origin + url.pathname.replace(/\/$/, '');
  }

  async remove(session: Session, id: string) {
    const { system, address, secretRef } = await this.find(session, id);
    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable('links').set({ removedAt: new Date() }).where('id', '=', id).execute();
      await this.record(trx, session, 'link.removed', id, { system, address });
    });
    await this.secrets.remove(secretRef);
    return { ok: true };
  }

  /** Brings in what is new. Running it again is safe: every invoice of the other system comes once. */
  async run(session: Session, id: string): Promise<RunAnswer> {
    const link = await this.db
      .updateTable('links')
      .set({ runningSince: sql<Date>`now()` })
      .where('companyId', '=', session.companyId)
      .where('id', '=', id)
      .where('removedAt', 'is', null)
      .where(sql<boolean>`(running_since is null or running_since < now() - ${LONGEST_RUN}::interval)`)
      .returningAll()
      .executeTakeFirst();
    if (!link) {
      await this.find(session, id);
      throw conflict('This import is already running.');
    }
    let problem: string | null = null;
    let cursor = link.cursor;
    try {
      const items = await this.db
        .selectFrom('linkItems')
        .select(['externalId', 'state', 'changedAt'])
        .where('linkId', '=', id)
        .execute();
      const known = new Map(items.map((item) => [item.externalId, item]));
      const source = this.sourceOf(link, await this.secrets.read<Secret>(link.secretRef));
      const batch = await this.talk(() =>
        source.read({
          from: link.importFrom,
          since: link.cursor && new Date(link.cursor.getTime() - OVERLAP_MS),
          // A skipped one that changed there gets another chance.
          isKnown: (externalId, changedAt) => {
            const item = known.get(externalId);
            return item !== undefined && (item.state !== 'skipped' || +item.changedAt === +changedAt);
          },
          limit: INVOICES_AT_ONCE,
        }),
      );
      const answer: RunAnswer = { created: 0, toCheck: [], hasMore: batch.hasMore };
      const products = await this.db
        .selectFrom('products')
        .selectAll()
        .where('companyId', '=', session.companyId)
        .where('archivedAt', 'is', null)
        .execute();
      const byName = new Map(products.map((product) => [product.name.toLowerCase(), product]));
      for (const invoice of batch.invoices) {
        const item = await this.db
          .transaction()
          .execute((trx) => this.take(trx, session, link, invoice, byName));
        if (!item) continue;
        if (item.invoiceId) answer.created += 1;
        if (item.state !== 'imported')
          answer.toCheck.push({
            number: invoice.number,
            invoiceId: item.invoiceId,
            message: item.message!,
          });
      }
      cursor = batch.cursor;
      return answer;
    } catch (error) {
      problem = error instanceof AppError ? error.message : 'The import stopped in the middle. Try again.';
      throw error;
    } finally {
      await this.db
        .updateTable('links')
        .set({ runningSince: null, lastRunAt: new Date(), lastProblem: problem, cursor })
        .where('id', '=', id)
        .execute();
    }
  }

  /** The draft and the note that it is here are saved together, so an invoice cannot come in twice. */
  private async take(
    trx: Trx,
    session: Session,
    link: Link,
    source: SourceInvoice,
    products: Map<string, Selectable<Products>>,
  ) {
    const save = async (
      state: 'imported' | 'check' | 'skipped',
      message: string | null,
      invoiceId?: string,
    ) =>
      trx
        .updateTable('linkItems')
        .set({ state, message, invoiceId: invoiceId ?? null, updatedAt: new Date() })
        .where('linkId', '=', link.id)
        .where('externalId', '=', source.externalId)
        .returning(['state', 'message', 'invoiceId'])
        .executeTakeFirstOrThrow();
    const claimed = await trx
      .insertInto('linkItems')
      .values({
        companyId: link.companyId,
        linkId: link.id,
        externalId: source.externalId,
        number: source.number,
        changedAt: source.changedAt,
        state: 'skipped',
      })
      .onConflict((conflict) =>
        conflict
          .columns(['linkId', 'externalId'])
          .doUpdateSet({ number: source.number, changedAt: source.changedAt })
          .where('linkItems.state', '=', 'skipped'),
      )
      .returning('id')
      .executeTakeFirst();
    if (!claimed) return null;

    const refusal = this.whyNot(session, source);
    if (refusal) return save('skipped', refusal);
    const parsed = invoiceInput.safeParse({
      branchId: link.branchId,
      buyerType: source.customer?.isBusiness ? 'business' : 'consumer',
      currency: source.currency,
      supplyDate: source.supplyDate,
      dueDate: source.dueDate,
      paymentMeansCode: link.paymentMeansCode,
      orderReference: source.orderReference?.slice(0, 50),
      note: `${NAMES[link.system as keyof typeof NAMES]} ${source.number}`,
      lines: source.lines.map((line) => this.lineOf(line, products.get(line.name.toLowerCase()))),
    });
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      return save('skipped', `This app cannot save it. ${issue!.message} (${issue!.path.join(' ')}).`);
    }
    const customerId = source.customer ? await this.customerFor(trx, session, source.customer) : null;
    const draft = await this.invoices.insertDraft(trx, session, { ...parsed.data, customerId });
    const toCheck: string[] = source.warning ? [source.warning] : [];
    const difference = dec(draft.grandTotal).minus(source.total).abs();
    const totals = `The total is ${source.total} there and ${draft.grandTotal} here.`;
    // Two systems can round each line another way. More than one cent for each line is something else.
    if (difference.greaterThan(dec(source.lines.length).times('0.01')))
      toCheck.push(`${totals} Check the lines and the tax.`);
    if (draft.currency !== LOCAL_CURRENCY[session.country])
      toCheck.push(`It is in ${draft.currency}. Enter the exchange rate.`);
    if (toCheck.length > 0) return save('check', toCheck.join(' '), draft.id);
    return save('imported', difference.isZero() ? null : `${totals} That is rounding.`, draft.id);
  }

  private whyNot(session: Session, source: SourceInvoice): string | null {
    if (source.problem) return source.problem;
    if (source.lines.length === 0) return 'It has no lines.';
    if (source.lines.some((line) => dec(line.net).isNegative() || !dec(line.quantity).greaterThan(0)))
      return 'It has a line below zero. Make this invoice by hand, with a discount on a line.';
    if (session.country === 'AE' && !source.customer?.isBusiness)
      return 'It is for a consumer, and UAE e-invoicing does not cover consumers.';
    return null;
  }

  /** A product with the same name gives what the other system does not know, such as the official codes. */
  private lineOf(line: SourceLine, product: Selectable<Products> | undefined): LineFields {
    const isZero = line.taxRate === 0;
    // Zero tax can have several official reasons. Without one, the check asks a person before sending.
    const tax = product && isZero === (product.taxCategory !== 'S') ? product : undefined;
    return {
      productId: product?.id,
      kind: product?.kind ?? (line.isService ? 'service' : 'goods'),
      name: line.name,
      description: line.description?.slice(0, 1000) ?? product?.description,
      unitCode: line.unitCode ?? product?.unitCode ?? 'H87',
      classificationCode: product?.classificationCode,
      quantity: line.quantity,
      ...priceOf(line),
      taxCategory: tax?.taxCategory ?? (isZero ? 'Z' : 'S'),
      taxReasonCode: tax?.taxReasonCode,
    };
  }

  /** The same customer is found by tax number, or else by name. A new one is added with what we got. */
  private async customerFor(trx: Trx, session: Session, customer: SourceCustomer): Promise<string | null> {
    const sameName = sql<boolean>`lower(legal_name) = lower(${customer.name})`;
    const found = await trx
      .selectFrom('customers')
      .select('id')
      .where('companyId', '=', session.companyId)
      .where('archivedAt', 'is', null)
      .where((eb) =>
        customer.taxNumber
          ? eb.or([eb('taxNumber', '=', customer.taxNumber), eb.and([eb('taxNumber', 'is', null), sameName])])
          : sameName,
      )
      .orderBy(sql`tax_number is null`)
      .orderBy('createdAt')
      .limit(1)
      .executeTakeFirst();
    if (found) return found.id;
    const { isBusiness, name, country, email, ...address } = customer;
    const parsed = customerInput.safeParse({
      ...address,
      type: isBusiness ? 'business' : 'consumer',
      legalName: name,
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email ?? '') ? email : null,
      country: country ?? session.country,
    });
    if (!parsed.success) return null;
    const row = (await this.customers.insert(trx, session, parsed.data)) as { id: string };
    return row.id;
  }

  private sourceOf(link: Pick<Link, 'system' | 'address' | 'databaseName'>, secret: Secret): Source {
    const { address, databaseName } = link;
    const shared = { address, timeoutMs: TIMEOUT_MS, allowInside: this.config.ALLOW_LOCAL_LINKS };
    return 'apiKey' in secret
      ? new OdooSource({ ...shared, databaseName, apiKey: secret.apiKey })
      : new ShopifySource({ ...shared, ...secret });
  }

  /** Turns a problem of the other side into an answer that a person understands. */
  private async talk<T>(ask: () => Promise<T>): Promise<T> {
    try {
      return await ask();
    } catch (error) {
      if (error instanceof SourceError || error instanceof RefusedAddress)
        throw new AppError(502, error.message);
      const { code, message } = error as { code?: string; message?: string };
      if (code || message?.startsWith('No answer') || message?.startsWith('The answer'))
        throw new AppError(502, `The other system does not answer. ${message}`);
      throw error;
    }
  }

  private record(trx: Trx, session: Session, action: string, id: string, after: object) {
    return this.audit.record(trx, {
      companyId: session.companyId,
      userId: session.userId,
      action,
      entityType: 'link',
      entityId: id,
      after,
    });
  }
}

const NAMES = { odoo: 'Odoo', shopify: 'Shopify' };
