import { TAX_REASONS } from '../codes.js';
import { dec, money } from '../money.js';
import { calculate, groupTax, taxRateFor } from '../tax.js';
import type { Problem, Rule } from './types.js';

const meta = {
  country: 'both',
  level: 'error',
  checkedOn: '2026-12-28',
  validFrom: '2018-01-01',
  sourceVersion: 'app-1',
} as const;
const OWN = 'docs/rules.md';

export const commonRules: Rule[] = [
  {
    ...meta,
    code: 'APP-LINES',
    title: 'An invoice has at least one line with a value',
    source: OWN,
    check: (invoice) =>
      invoice.lines.length === 0
        ? [{ field: 'lines', message: 'Add at least one line.' }]
        : invoice.lines.flatMap((line, index) =>
            dec(line.netAmount).isNegative()
              ? [
                  {
                    field: `lines.${index}.discountAmount`,
                    message: `Line ${index + 1}: the discount is larger than the line. Lower it.`,
                  },
                ]
              : [],
          ),
  },
  {
    ...meta,
    code: 'APP-TOTALS',
    title: 'Lines, tax and totals add up exactly',
    source: OWN,
    check: (invoice) => {
      const expected = calculate(invoice.lines, invoice.exchangeRate).totals;
      return (Object.keys(expected) as (keyof typeof expected)[]).flatMap((key) =>
        money(invoice.totals[key]) === expected[key]
          ? []
          : [
              {
                field: `totals.${key}`,
                message: `The total is ${invoice.totals[key]} but the lines give ${expected[key]}. Save the invoice again to recalculate it.`,
              },
            ],
      );
    },
  },
  {
    ...meta,
    code: 'APP-RATE',
    title: 'Each line uses the tax rate of its category on the supply date',
    source: OWN,
    check: (invoice) =>
      invoice.lines.flatMap((line, index) => {
        const rate = taxRateFor(invoice.country, line.taxCategory, invoice.supplyDate ?? invoice.issueDate);
        return money(line.taxRate) === rate
          ? []
          : [
              {
                field: `lines.${index}.taxRate`,
                message: `Line ${index + 1}: the tax rate must be ${rate}, not ${money(line.taxRate)}.`,
              },
            ];
      }),
  },
  {
    ...meta,
    code: 'APP-TAX-REASON',
    title: 'A line without tax says why, with an official code',
    source: OWN,
    check: (invoice) => {
      const problems: Problem[] = [];
      const reasons = TAX_REASONS[invoice.country];
      invoice.lines.forEach((line, index) => {
        const allowed = reasons.filter((reason) => reason.category === line.taxCategory);
        if (line.taxCategory === 'S' || allowed.length === 0) return;
        if (!allowed.some((reason) => reason.code === line.taxReasonCode))
          problems.push({
            field: `lines.${index}.taxReasonCode`,
            message: `Line ${index + 1}: choose the official reason why no tax is charged.`,
          });
      });
      for (const group of groupTax(invoice.lines)) {
        const codes = new Set(
          invoice.lines
            .filter((line) => line.taxCategory === group.category && line.taxCategory !== 'S')
            .map((line) => line.taxReasonCode),
        );
        if (codes.size > 1)
          problems.push({
            field: 'lines',
            message: `Lines with tax type ${group.category} use different reasons. Put them on separate invoices.`,
          });
      }
      return problems;
    },
  },
  {
    ...meta,
    code: 'APP-CREDIT',
    title: 'A credit note points to its original invoice and gives a reason',
    source: OWN,
    check: (invoice) => {
      if (invoice.type !== 'credit_note') return [];
      const problems: Problem[] = [];
      if (!invoice.originalNumber)
        problems.push({ field: 'originalInvoiceId', message: 'Choose the invoice you are correcting.' });
      if (!invoice.creditReason?.trim())
        problems.push({ field: 'creditReason', message: 'Write why you are correcting the invoice.' });
      return problems;
    },
  },
  {
    ...meta,
    code: 'APP-BUYER',
    title: 'A business invoice names its buyer',
    source: OWN,
    check: (invoice) =>
      invoice.buyerType === 'business' && !invoice.buyer?.legalName
        ? [{ field: 'customerId', message: 'Choose the customer for this invoice.' }]
        : [],
  },
];
