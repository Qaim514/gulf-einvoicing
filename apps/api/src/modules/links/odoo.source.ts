import { dec } from '@gulf/core';
import { safeRequest } from '../../common/safe-http.js';
import {
  type Source,
  type SourceBatch,
  type SourceCustomer,
  SourceError,
  type SourceLine,
  type SourceQuery,
} from './source.js';

export interface OdooSettings {
  address: string;
  databaseName: string;
  apiKey: string;
  timeoutMs: number;
  allowInside: boolean;
}

/** Odoo gives a link to another record as [id, name], and an empty value as false. */
type Link = [number, string] | false;
type Text = string | false;
interface Move {
  id: number;
  name: string;
  invoice_date: Text;
  invoice_date_due: Text;
  ref: Text;
  partner_id: Link;
  currency_id: Link;
  amount_total: number;
  write_date: string;
}
interface MoveLine {
  move_id: Link;
  name: Text;
  quantity: number;
  price_unit: number;
  price_subtotal: number;
  tax_ids: number[];
  product_id: Link;
  product_uom_id: Link;
}
interface Partner {
  id: number;
  name: string;
  is_company: boolean;
  vat: Text;
  email: Text;
  street: Text;
  street2: Text;
  city: Text;
  zip: Text;
  country_id: Link;
}
interface Tax {
  id: number;
  amount: number;
  amount_type: string;
  price_include: boolean;
}

const READ_AT_ONCE = 100;
const UNIT_CODES: Record<string, SourceLine['unitCode']> = {
  units: 'H87',
  hours: 'HUR',
  days: 'DAY',
  kg: 'KGM',
  l: 'LTR',
  m: 'MTR',
};
const NOT_CLEAR = 'Odoo answered with something that this app does not understand.';

const text = (value: Text): string | null => value || null;
const unitOf = (line: MoveLine): string => (line.product_uom_id ? line.product_uom_id[1].toLowerCase() : '');
const idOf = (link: Link): number | null => (link ? link[0] : null);
/** Odoo writes a time in UTC as "2026-12-28 10:00:00". */
const toOdoo = (time: Date): string => time.toISOString().slice(0, 19).replace('T', ' ');
const fromOdoo = (time: string): Date => new Date(`${time.replace(' ', 'T')}Z`);

/** Reads posted customer invoices through Odoo's JSON-2 API, which came with Odoo 19. */
export class OdooSource implements Source {
  constructor(private readonly settings: OdooSettings) {}

  private async call<T>(model: string, method: string, body: object): Promise<T> {
    const { address, databaseName, apiKey, timeoutMs, allowInside } = this.settings;
    const answer = await safeRequest(`${address}/json/2/${model}/${method}`, {
      method: 'POST',
      headers: {
        authorization: `bearer ${apiKey}`,
        'content-type': 'application/json',
        'user-agent': 'Gulf-e-invoicing',
        ...(databaseName && { 'x-odoo-database': databaseName }),
      },
      body: JSON.stringify({ context: { lang: 'en_US' }, ...body }),
      timeoutMs,
      maxBytes: 20_000_000,
      allowInside,
    });
    if (answer.status === 401 || answer.status === 403)
      throw new SourceError('Odoo refused the API key, or its user may not read invoices.');
    let data: unknown;
    try {
      data = JSON.parse(answer.body);
    } catch {
      data = undefined;
    }
    if (answer.status === 200 && data !== undefined) return data as T;
    // Odoo's own errors have a name. A 404 without one comes from some other server, or an older Odoo.
    const { name, message } = (data ?? {}) as { name?: string; message?: string };
    if (answer.status === 404 && !name)
      throw new SourceError('This address has no Odoo with the JSON-2 API. It needs Odoo 19 or newer.');
    if (answer.status === 200) throw new SourceError(NOT_CLEAR);
    throw new SourceError(`Odoo answered ${answer.status}. ${(message ?? '').slice(0, 300)}`.trim());
  }

  /** Reads records in parts. Without any IDs there is nothing to ask. */
  private async readAll<T>(model: string, ids: Iterable<number>, fields: (keyof T)[]): Promise<T[]> {
    const wanted = [...new Set(ids)];
    const rows: T[] = [];
    for (let at = 0; at < wanted.length; at += READ_AT_ONCE)
      rows.push(
        ...(await this.call<T[]>(model, 'read', { ids: wanted.slice(at, at + READ_AT_ONCE), fields })),
      );
    return rows;
  }

  async test(): Promise<void> {
    const rows = await this.call('account.move', 'search', { domain: [], limit: 1 });
    if (!Array.isArray(rows)) throw new SourceError(NOT_CLEAR);
  }

  async read({ from, since, isKnown, limit }: SourceQuery): Promise<SourceBatch> {
    const domain: unknown[] = [
      ['move_type', '=', 'out_invoice'],
      ['state', '=', 'posted'],
      ['invoice_date', '>=', from],
    ];
    if (since) domain.push(['write_date', '>=', toOdoo(since)]);
    // The whole list comes first, in one answer. Reading page by page would miss an invoice when
    // an earlier one changes in between and moves to the end.
    const all = await this.call<Pick<Move, 'id' | 'write_date'>[]>('account.move', 'search_read', {
      domain,
      fields: ['write_date'],
      order: 'write_date asc, id asc',
    });
    const fresh = all.filter((move) => !isKnown(String(move.id), fromOdoo(move.write_date)));
    const taken = fresh.slice(0, limit).map((move) => move.id);
    const hasMore = fresh.length > taken.length;
    const newest = all.at(-1);
    const cursor = newest && !hasMore ? fromOdoo(newest.write_date) : since;
    const moves = await this.readAll<Move>('account.move', taken, [
      'id',
      'name',
      'invoice_date',
      'invoice_date_due',
      'ref',
      'partner_id',
      'currency_id',
      'amount_total',
      'write_date',
    ]);
    const lines: MoveLine[] = [];
    for (let at = 0; at < taken.length; at += READ_AT_ONCE)
      lines.push(
        ...(await this.call<MoveLine[]>('account.move.line', 'search_read', {
          // The other kinds are the tax and payment rows of the bookkeeping, and headings.
          domain: [
            ['move_id', 'in', taken.slice(at, at + READ_AT_ONCE)],
            ['display_type', '=', 'product'],
          ],
          fields: [
            'move_id',
            'name',
            'quantity',
            'price_unit',
            'price_subtotal',
            'tax_ids',
            'product_id',
            'product_uom_id',
          ],
          order: 'move_id, sequence, id',
        })),
      );
    const [partners, taxes, products] = await Promise.all([
      this.readAll<Partner>(
        'res.partner',
        moves.flatMap((move) => idOf(move.partner_id) ?? []),
        ['id', 'name', 'is_company', 'vat', 'email', 'street', 'street2', 'city', 'zip', 'country_id'],
      ),
      this.readAll<Tax>(
        'account.tax',
        lines.flatMap((line) => line.tax_ids),
        ['id', 'amount', 'amount_type', 'price_include'],
      ),
      this.readAll<{ id: number; type: string }>(
        'product.product',
        lines.flatMap((line) => idOf(line.product_id) ?? []),
        ['id', 'type'],
      ),
    ]);
    const countries = await this.readAll<{ id: number; code: string }>(
      'res.country',
      partners.flatMap((partner) => idOf(partner.country_id) ?? []),
      ['id', 'code'],
    );
    const byId = <T extends { id: number }>(rows: T[]) => new Map(rows.map((row) => [row.id, row]));
    const maps = {
      partners: byId(partners),
      taxes: byId(taxes),
      products: byId(products),
      countries: byId(countries),
    };

    const toCustomer = (partner: Partner): SourceCustomer => ({
      isBusiness: partner.is_company || Boolean(partner.vat),
      name: partner.name,
      taxNumber: text(partner.vat),
      email: text(partner.email),
      street: text(partner.street),
      district: text(partner.street2),
      city: text(partner.city),
      postalCode: text(partner.zip),
      country: maps.countries.get(idOf(partner.country_id) ?? 0)?.code ?? null,
    });
    const toLine = (line: MoveLine): SourceLine => {
      const own = line.tax_ids.flatMap((id) => maps.taxes.get(id) ?? []);
      const [title = '', ...rest] = (line.name || (line.product_id && line.product_id[1]) || '').split('\n');
      return {
        name: title.replace(/^\[[^\]]*\]\s*/, '').slice(0, 200),
        description: rest.join(' ').trim() || null,
        isService: maps.products.get(idOf(line.product_id) ?? 0)?.type === 'service',
        unitCode: UNIT_CODES[unitOf(line)] ?? null,
        quantity: dec(line.quantity).toFixed(),
        net: dec(line.price_subtotal).toFixed(2),
        // A price that already holds the tax would look like a discount here.
        unitPrice: own.some((tax) => tax.price_include) ? null : dec(line.price_unit).toFixed(),
        taxRate: own.reduce((sum, tax) => sum + (tax.amount_type === 'percent' ? tax.amount : 0), 0),
      };
    };
    return {
      cursor,
      hasMore,
      invoices: moves.map((move) => {
        const partner = maps.partners.get(idOf(move.partner_id) ?? 0);
        const own = lines.filter((line) => idOf(line.move_id) === move.id);
        const strange = own.find((line) => unitOf(line) && !UNIT_CODES[unitOf(line)]);
        return {
          externalId: String(move.id),
          number: move.name,
          changedAt: fromOdoo(move.write_date),
          supplyDate: text(move.invoice_date) ?? from,
          dueDate: text(move.invoice_date_due),
          currency: move.currency_id ? move.currency_id[1] : '',
          orderReference: text(move.ref),
          customer: partner ? toCustomer(partner) : null,
          lines: own.map(toLine),
          total: dec(move.amount_total).toFixed(2),
          ...(strange?.product_uom_id && {
            warning: `Odoo counts "${toLine(strange).name}" in ${strange.product_uom_id[1]}. Check the unit.`,
          }),
        };
      }),
    };
  }
}
