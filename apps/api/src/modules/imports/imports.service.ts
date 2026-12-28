import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { type InvoiceFields, invoiceInput } from '@gulf/contracts';
import { parse } from 'csv-parse/sync';
import { AppError } from '../../common/errors.js';
import { RequestKeys } from '../../common/request-keys.js';
import type { Session } from '../../common/session.js';
import { Database } from '../../database/database.js';
import { BranchesService } from '../companies/branches.service.js';
import { InvoicesService } from '../invoices/invoices.service.js';

export const IMPORT_COLUMNS = [
  'invoice_ref',
  'branch',
  'customer',
  'buyer_type',
  'supply_date',
  'due_date',
  'currency',
  'exchange_rate',
  'payment_means',
  'item',
  'kind',
  'quantity',
  'unit',
  'unit_price',
  'discount',
  'tax_type',
  'tax_reason',
  'hs_code',
] as const;
const REQUIRED = ['invoice_ref', 'item', 'quantity', 'unit_price'] as const;
type Row = Partial<Record<(typeof IMPORT_COLUMNS)[number], string>>;

/** The column that each field came from, so a message can point at it. */
const COLUMN_OF: Record<string, string> = {
  buyerType: 'buyer_type',
  supplyDate: 'supply_date',
  dueDate: 'due_date',
  exchangeRate: 'exchange_rate',
  paymentMeansCode: 'payment_means',
  name: 'item',
  unitCode: 'unit',
  unitPrice: 'unit_price',
  discountAmount: 'discount',
  taxCategory: 'tax_type',
  taxReasonCode: 'tax_reason',
  classificationCode: 'hs_code',
};
const HEADER_COLUMNS = [
  'branch',
  'customer',
  'buyer_type',
  'supply_date',
  'due_date',
  'currency',
  'exchange_rate',
  'payment_means',
] as const;

export interface BadRow {
  row: number;
  column: string | null;
  message: string;
}
export interface ImportResult {
  rows: number;
  created: { ref: string; id: string }[];
  /** Invoices from this same file that an earlier upload already saved. */
  alreadyImported: string[];
  badRows: BadRow[];
}

@Injectable()
export class ImportsService {
  constructor(
    private readonly db: Database,
    private readonly keys: RequestKeys,
    private readonly invoices: InvoicesService,
    private readonly branches: BranchesService,
  ) {}

  /** One row is one line. Rows with the same invoice_ref become one draft invoice. */
  async run(session: Session, csv: string): Promise<ImportResult> {
    const rows = this.read(csv);
    const customers = await this.db
      .selectFrom('customers')
      .select(['id', 'legalName', 'taxNumber', 'type'])
      .where('companyId', '=', session.companyId)
      .where('archivedAt', 'is', null)
      .execute();
    const branches = await this.branches.list(session);
    const findBranch = (text: string) =>
      branches.find((one) => [one.code, one.name].some((name) => name.toLowerCase() === text.toLowerCase()));
    const findCustomer = (text: string) =>
      customers.find((one) => one.taxNumber === text || one.legalName.toLowerCase() === text.toLowerCase());

    const groups = new Map<string, { row: number; data: Row }[]>();
    const badRows: BadRow[] = [];
    rows.forEach((data, index) => {
      const row = index + 2; // Row 1 holds the column names.
      const missing = REQUIRED.filter((column) => !data[column]);
      for (const column of missing) badRows.push({ row, column, message: `Fill in ${column}.` });
      if (data.invoice_ref)
        groups.set(data.invoice_ref, [...(groups.get(data.invoice_ref) ?? []), { row, data }]);
    });

    const file = createHash('sha256').update(csv).digest('hex');
    const result: ImportResult = { rows: rows.length, created: [], alreadyImported: [], badRows };
    for (const [ref, group] of groups) {
      const problems = badRows.filter((bad) => group.some(({ row }) => row === bad.row));
      const input = problems.length === 0 ? this.toInvoice(group, findCustomer, findBranch, problems) : null;
      if (!input) {
        for (const problem of problems) if (!badRows.includes(problem)) badRows.push(problem);
        // Half an invoice would be wrong, so its good rows wait too, and the list says so.
        const bad = new Set(problems.map((problem) => problem.row));
        for (const { row } of group)
          if (!bad.has(row))
            badRows.push({
              row,
              column: null,
              message: `Skipped, because row ${[...bad][0]} of invoice ${ref} has a mistake.`,
            });
        continue;
      }
      let isNew = false;
      const request = {
        companyId: session.companyId,
        action: 'imports.invoice',
        key: `${file}:${createHash('sha256').update(ref).digest('hex')}`,
        content: null,
      };
      const saved = await this.db.transaction().execute((trx) =>
        this.keys.once(trx, request, async () => {
          isNew = true;
          const { id } = await this.invoices.insertDraft(trx, session, input);
          return { id };
        }),
      );
      if (isNew) result.created.push({ ref, id: saved.id });
      else result.alreadyImported.push(ref);
    }
    badRows.sort((a, b) => a.row - b.row);
    return result;
  }

  private read(csv: string): Row[] {
    let table: string[][];
    try {
      table = parse(csv, {
        bom: true,
        trim: true,
        skip_empty_lines: true,
        relax_column_count: true,
        delimiter: [',', ';'],
      });
    } catch (error) {
      throw new AppError(400, `This file is not a valid CSV file. ${(error as Error).message}`);
    }
    const names = (table[0] ?? []).map((name) => name.toLowerCase());
    const missing = REQUIRED.filter((column) => !names.includes(column));
    if (missing.length > 0)
      throw new AppError(400, `The first row must name these columns: ${missing.join(', ')}.`);
    return table
      .slice(1)
      .map((cells) => Object.fromEntries(names.map((name, index) => [name, cells[index] ?? ''])));
  }

  private toInvoice(
    group: { row: number; data: Row }[],
    findCustomer: (text: string) => { id: string; type: 'business' | 'consumer' } | undefined,
    findBranch: (text: string) => { id: string } | undefined,
    problems: BadRow[],
  ): InvoiceFields | null {
    const first = group[0]!;
    const customer = first.data.customer ? findCustomer(first.data.customer) : undefined;
    if (first.data.customer && !customer)
      problems.push({
        row: first.row,
        column: 'customer',
        message: `No customer is called ${first.data.customer}. Add the customer first.`,
      });
    const branch = first.data.branch ? findBranch(first.data.branch) : undefined;
    if (first.data.branch && !branch)
      problems.push({
        row: first.row,
        column: 'branch',
        message: `No branch is called ${first.data.branch}.`,
      });
    for (const { row, data } of group.slice(1))
      for (const column of HEADER_COLUMNS)
        if (data[column] && data[column] !== first.data[column])
          problems.push({ row, column, message: `This differs from row ${first.row} of the same invoice.` });

    const { data } = first;
    const parsed = invoiceInput.safeParse({
      branchId: branch?.id,
      customerId: customer?.id,
      buyerType: data.buyer_type?.toLowerCase() || customer?.type || 'business',
      currency: data.currency || undefined,
      exchangeRate: data.exchange_rate || undefined,
      supplyDate: data.supply_date,
      dueDate: data.due_date,
      paymentMeansCode: data.payment_means,
      lines: group.map(({ data: line }) => ({
        kind: line.kind?.toLowerCase() || undefined,
        name: line.item,
        unitCode: line.unit || undefined,
        classificationCode: line.hs_code,
        quantity: line.quantity,
        unitPrice: line.unit_price,
        discountAmount: line.discount || undefined,
        taxCategory: line.tax_type?.toUpperCase() || undefined,
        taxReasonCode: line.tax_reason,
      })),
    });
    for (const issue of parsed.error?.issues ?? []) {
      const [top, index, field] = issue.path as [string, number?, string?];
      const row = top === 'lines' && index !== undefined ? group[index]!.row : first.row;
      const name = field ?? top;
      problems.push({ row, column: COLUMN_OF[name] ?? name, message: issue.message });
    }
    if (parsed.success)
      parsed.data.lines.forEach((line, index) => {
        if (Number(line.discountAmount) > Number(line.quantity) * Number(line.unitPrice))
          problems.push({
            row: group[index]!.row,
            column: 'discount',
            message: 'The discount is larger than the line.',
          });
      });
    return problems.length === 0 && parsed.success ? parsed.data : null;
  }
}
