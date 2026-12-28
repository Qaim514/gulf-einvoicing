import { addDays, dec, localDateTime, money, sum } from '@gulf/core';

type Value = string | number | boolean | number[] | null | [number, string];
type Row = { id: number } & Record<string, Value>;
/** A field, its operator and its value. All must be true, as in Odoo without "|" and "!". */
type Condition = [string, string, unknown];

export const ODOO_KEY = 'demo-odoo-key';
/** What each kind of record has here. Another field is refused, as the real one does. */
const FIELDS: Record<string, string[]> = {
  'account.move':
    'id name move_type state invoice_date invoice_date_due ref partner_id currency_id amount_untaxed amount_tax amount_total write_date'.split(
      ' ',
    ),
  'account.move.line':
    'id move_id sequence display_type name quantity price_unit discount price_subtotal tax_ids product_id product_uom_id'.split(
      ' ',
    ),
  'res.partner': 'id name is_company vat email street street2 city zip country_id'.split(' '),
  'res.country': 'id name code'.split(' '),
  'account.tax': 'id name amount amount_type price_include'.split(' '),
  'product.product': 'id name type'.split(' '),
};
const PARAMETERS: Record<string, string[]> = {
  search: ['domain', 'offset', 'limit', 'order'],
  search_read: ['domain', 'fields', 'offset', 'limit', 'order'],
  read: ['ids', 'fields'],
};

export interface NewOdooInvoice {
  partner: number;
  date: string;
  dueDate?: string;
  ref?: string;
  state?: 'draft' | 'posted' | 'cancel';
  type?: 'out_invoice' | 'out_refund';
  currency?: string;
  writeDate?: string;
  lines: {
    name: string;
    quantity: number;
    price: number;
    discount?: number;
    unit?: string;
    tax?: number;
    product?: number;
  }[];
}
class OdooError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** One Odoo database with a few invented companies and invoices. */
export class OdooDatabase {
  readonly tables: Record<string, Row[]>;
  private nextId = 100;

  constructor(readonly country: 'SA' | 'AE') {
    const isSaudi = country === 'SA';
    const rate = isSaudi ? 15 : 5;
    this.tables = {
      'account.move': [],
      'account.move.line': [],
      'res.country': [
        { id: 192, name: 'Saudi Arabia', code: 'SA' },
        { id: 2, name: 'United Arab Emirates', code: 'AE' },
      ],
      'account.tax': [
        { id: 1, name: `${rate}%`, amount: rate, amount_type: 'percent', price_include: false },
        { id: 2, name: `${rate}% included`, amount: rate, amount_type: 'percent', price_include: true },
        { id: 3, name: '0%', amount: 0, amount_type: 'percent', price_include: false },
      ],
      'product.product': [
        { id: 1, name: 'Office chair', type: 'consu' },
        { id: 2, name: 'Consulting', type: 'service' },
      ],
      'res.partner': [
        {
          id: 10,
          name: isSaudi ? 'Najd Trading Company' : 'Creek Trading LLC',
          is_company: true,
          vat: isSaudi ? '310122393500003' : '100234567890003',
          email: 'accounts@example.com',
          street: isSaudi ? 'King Fahd Road' : 'Al Maktoum Road',
          street2: isSaudi ? 'Al Olaya' : 'Deira',
          city: isSaudi ? 'Riyadh' : 'Dubai',
          zip: isSaudi ? '12211' : null,
          country_id: isSaudi ? 192 : 2,
        },
        {
          id: 11,
          name: 'Mona Khalid',
          is_company: false,
          vat: null,
          email: null,
          street: null,
          street2: null,
          city: null,
          zip: null,
          country_id: isSaudi ? 192 : 2,
        },
      ],
    };
  }

  /** Works the amounts out as Odoo does: each line is rounded, then the tax of the invoice. */
  addInvoice(input: NewOdooInvoice): Row {
    const id = this.nextId++;
    const taxes = this.tables['account.tax']!;
    const lines = input.lines.map((line, index): Row => {
      const tax = taxes.find((one) => one.id === (line.tax ?? 1))!;
      const gross = dec(line.price)
        .times(line.quantity)
        .times(dec(100).minus(line.discount ?? 0))
        .div(100);
      const net = tax['price_include']
        ? gross.div(
            dec(tax['amount'] as number)
              .div(100)
              .plus(1),
          )
        : gross;
      return {
        id: this.nextId++,
        move_id: id,
        sequence: index * 10,
        display_type: 'product',
        name: line.name,
        quantity: line.quantity,
        price_unit: line.price,
        discount: line.discount ?? 0,
        price_subtotal: Number(money(net)),
        tax_ids: [tax.id],
        product_id: line.product ?? null,
        product_uom_id: [1, line.unit ?? 'Units'],
      };
    });
    const net = sum(lines.map((line) => line['price_subtotal'] as number));
    const tax = dec(
      money(
        sum(
          lines.map((line) =>
            dec(line['price_subtotal'] as number)
              .times(taxes.find((one) => one.id === (line['tax_ids'] as number[])[0])!['amount'] as number)
              .div(100),
          ),
        ),
      ),
    );
    const move: Row = {
      id,
      name: `INV/${input.date.slice(0, 4)}/${String(id).padStart(5, '0')}`,
      move_type: input.type ?? 'out_invoice',
      state: input.state ?? 'posted',
      invoice_date: input.date,
      invoice_date_due: input.dueDate ?? input.date,
      ref: input.ref ?? null,
      partner_id: input.partner,
      currency_id: [1, input.currency ?? (this.country === 'SA' ? 'SAR' : 'AED')],
      amount_untaxed: net.toNumber(),
      amount_tax: tax.toNumber(),
      amount_total: net.plus(tax).toNumber(),
      write_date: input.writeDate ?? new Date().toISOString().slice(0, 19).replace('T', ' '),
    };
    this.tables['account.move']!.push(move);
    this.tables['account.move.line']!.push(...lines, {
      // The row for the money that the customer owes. It is not a line of the invoice.
      id: this.nextId++,
      move_id: id,
      sequence: 10_000,
      display_type: 'payment_term',
      name: null,
      quantity: 0,
      price_unit: 0,
      discount: 0,
      price_subtotal: 0,
      tax_ids: [],
      product_id: null,
      product_uom_id: null,
    });
    return move;
  }

  call(model: string, method: string, body: Record<string, any>): unknown {
    const fields = FIELDS[model];
    const parameters = PARAMETERS[method];
    if (!fields) throw new OdooError(404, `The model '${model}' does not exist.`);
    if (!parameters) throw new OdooError(404, `The method '${model}.${method}' does not exist.`);
    const strange = Object.keys(body).find((name) => name !== 'context' && !parameters.includes(name));
    if (strange) throw new OdooError(422, `${method}() got an unexpected keyword argument '${strange}'`);
    const need = (name: string) => {
      if (!fields.includes(name)) throw new OdooError(422, `Invalid field '${name}' on '${model}'`);
      return name;
    };
    let rows = this.tables[model]!;
    if (method === 'read') {
      const ids = body['ids'] as number[];
      rows = ids.map((id) => {
        const row = rows.find((one) => one.id === id);
        if (!row) throw new OdooError(404, 'Record does not exist or has been deleted.');
        return row;
      });
    } else {
      const domain = (body['domain'] ?? []) as Condition[];
      rows = rows.filter((row) =>
        domain.every(([name, operator, value]) => matches(row[need(name)] ?? null, operator, value)),
      );
      for (const part of ((body['order'] as string | undefined) ?? 'id').split(',').reverse()) {
        const [name, direction] = part.trim().split(' ');
        need(name!);
        rows = rows.toSorted(
          (one, two) => compare(one[name!]!, two[name!]!) * (direction === 'desc' ? -1 : 1),
        );
      }
      const from = Number(body['offset'] ?? 0);
      rows = rows.slice(from, body['limit'] ? from + Number(body['limit']) : undefined);
      if (method === 'search') return rows.map((row) => row.id);
    }
    const wanted = ((body['fields'] as string[] | undefined) ?? fields).map(need);
    return rows.map((row) => ({
      id: row.id,
      ...Object.fromEntries(wanted.map((name) => [name, this.show(name, row[name] ?? null)])),
    }));
  }

  /** Odoo shows an empty field as false, and another record as its ID and its name. */
  private show(name: string, value: Value): unknown {
    if (value === null) return false;
    const model = {
      partner_id: 'res.partner',
      country_id: 'res.country',
      product_id: 'product.product',
      move_id: 'account.move',
    }[name];
    if (!model) return value;
    const row = this.tables[model]!.find((one) => one.id === value);
    return row ? [row.id, row['name']] : false;
  }
}

function compare(one: Value, two: Value): number {
  return one === two ? 0 : one! < two! ? -1 : 1;
}
function matches(value: Value, operator: string, wanted: unknown): boolean {
  if (operator === '=') return value === wanted;
  if (operator === '>=') return value !== null && (value as string) >= (wanted as string);
  if (operator === 'in') return (wanted as unknown[]).includes(value);
  throw new OdooError(422, `Invalid operator ${operator}`);
}

/** Plays Odoo 19 with its JSON-2 API. It knows only what Odoo's own guide describes. */
export class FakeOdoo {
  readonly databases: Record<string, OdooDatabase> = {
    'demo-sa': demo(new OdooDatabase('SA')),
    'demo-ae': demo(new OdooDatabase('AE')),
  };

  /** The path is /json/2/<model>/<method>. */
  answer(
    path: string,
    headers: { authorization?: string; database?: string },
    raw: string,
  ): { status: number; body: unknown } {
    try {
      const [, model, method] = /^\/json\/2\/([\w.]+)\/(\w+)$/.exec(path) ?? [];
      if (!model || !method) throw new OdooError(404, 'Not Found');
      if (headers.authorization !== `bearer ${ODOO_KEY}`) throw new OdooError(401, 'Invalid apikey');
      const database = this.databases[headers.database ?? ''];
      if (!database) throw new OdooError(404, 'No database is selected.');
      return { status: 200, body: database.call(model, method, JSON.parse(raw)) };
    } catch (error) {
      if (!(error instanceof OdooError)) throw error;
      const { message, status } = error;
      return {
        status,
        body: { name: 'odoo.exceptions.UserError', message, arguments: [message], context: {}, debug: '' },
      };
    }
  }
}

function demo(database: OdooDatabase): OdooDatabase {
  const today = localDateTime(database.country, new Date()).date;
  const chair = { name: '[CHAIR] Office chair', product: 1 };
  const consulting = { name: 'Consulting', product: 2, unit: 'Hours' };
  database.addInvoice({
    partner: 10,
    date: addDays(today, -40),
    lines: [{ ...chair, quantity: 1, price: 450 }],
  });
  database.addInvoice({
    partner: 10,
    date: addDays(today, -2),
    dueDate: addDays(today, 28),
    ref: 'PO-7781',
    lines: [
      { ...chair, quantity: 4, price: 450, discount: 10 },
      { ...consulting, quantity: 6.5, price: 300 },
    ],
  });
  database.addInvoice({
    partner: 10,
    date: addDays(today, -1),
    lines: [{ name: 'Printer paper', quantity: 3, price: 180, unit: 'Dozens' }],
  });
  database.addInvoice({
    partner: 11,
    date: today,
    lines: [{ ...chair, quantity: 1, price: 517.5, tax: 2 }],
  });
  return database;
}
