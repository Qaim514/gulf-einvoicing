import { dec, money, sum } from './money.js';
import { isSaudiTaxNumber, isUaeTaxNumber } from './rules/index.js';
import { taxRateFor } from './tax.js';
import { addDays } from './time.js';
import type { Country } from './types.js';
import type { ReadInvoice } from './xml/read.js';

export interface Signal {
  kind: 'duplicate' | 'bank' | 'tax' | 'stamp';
  /** Which check found it. Each check speaks at most once for an invoice. */
  code: string;
  message: string;
  /** The earlier invoice that this one looks like. */
  otherId?: string;
}
export interface EarlierInvoice {
  id: string;
  number: string;
  issueDate: string;
  currency: string;
  total: string;
  isCreditNote: boolean;
  /** Whether it charged any tax. */
  hasTax: boolean;
}

const compact = (value: string): string => value.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
/** The same number typed another way: INV-0012, inv 12 and INV/00012 are one number. */
const sameNumber = (value: string): string => compact(value).replace(/0+(?=\d)/g, '');

/** The two check digits of an IBAN catch a wrong or swapped digit. */
export function isIban(value: string): boolean {
  const iban = compact(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (letter) =>
    String(letter.charCodeAt(0) - 55),
  );
  return BigInt(digits) % 97n === 1n;
}

const DUPLICATE_DAYS = 10;

function duplicate(invoice: ReadInvoice, earlier: readonly EarlierInvoice[]): Signal | null {
  const others = earlier.filter((other) => other.isCreditNote === invoice.isCreditNote);
  const same = others.find((other) => sameNumber(other.number) === sameNumber(invoice.number));
  if (same)
    return {
      kind: 'duplicate',
      code: 'same-number',
      otherId: same.id,
      message: `This supplier already sent invoice ${same.number} on ${same.issueDate}.`,
    };
  const near = others.find(
    (other) =>
      other.currency === invoice.currency &&
      dec(other.total).equals(invoice.total) &&
      other.issueDate >= addDays(invoice.issueDate, -DUPLICATE_DAYS) &&
      other.issueDate <= addDays(invoice.issueDate, DUPLICATE_DAYS),
  );
  return near
    ? {
        kind: 'duplicate',
        code: 'same-total',
        otherId: near.id,
        message: `Invoice ${near.number} of ${near.issueDate} has the same total, ${money(invoice.total)} ${invoice.currency}. Is this the same purchase?`,
      }
    : null;
}

function* bank(invoice: ReadInvoice, known: string | null): Generator<Signal> {
  if (!invoice.bankAccount) return;
  const account = compact(invoice.bankAccount);
  if (known && compact(known) !== account)
    yield {
      kind: 'bank',
      code: 'bank-changed',
      message: `The bank account is new. Before it was ${known}, now it is ${invoice.bankAccount}. Call the supplier on a number that you already had, not one from this invoice.`,
    };
  if (/^[A-Z]{2}\d{2}/.test(account) && !isIban(account))
    yield {
      kind: 'bank',
      code: 'bank-invalid',
      message: `${invoice.bankAccount} is not a possible IBAN. Its check digits are wrong.`,
    };
}

function* tax(country: Country, invoice: ReadInvoice, earlier: readonly EarlierInvoice[]): Generator<Signal> {
  const charged = dec(invoice.tax);
  const { taxNumber } = invoice.seller;
  const isValid = country === 'SA' ? isSaudiTaxNumber : isUaeTaxNumber;
  if (charged.greaterThan(0) && !(taxNumber && isValid(taxNumber)))
    yield {
      kind: 'tax',
      code: 'tax-without-number',
      message: taxNumber
        ? `The invoice charges tax, but ${taxNumber} cannot be a tax number.`
        : 'The invoice charges tax, but the supplier gives no tax number.',
    };
  const standard = taxRateFor(country, 'S', invoice.issueDate);
  const odd = invoice.lines.find(
    (line) => line.taxCategory === 'S' && !dec(line.taxRate ?? 0).equals(standard),
  );
  if (odd)
    yield {
      kind: 'tax',
      code: 'tax-rate',
      message: `${odd.name} has ${money(odd.taxRate ?? 0)}% tax. The standard rate on ${invoice.issueDate} is ${standard}%.`,
    };
  // Tax is worked out on the summed lines of each rate, so a real invoice is never off by more than a little rounding.
  const expected = sum(
    invoice.lines.map((line) =>
      dec(line.net)
        .times(line.taxRate ?? 0)
        .div(100),
    ),
  );
  if (
    expected
      .minus(charged)
      .abs()
      .greaterThan(dec('0.01').times(invoice.lines.length + 1))
  )
    yield {
      kind: 'tax',
      code: 'tax-amount',
      message: `The invoice charges ${money(charged)} tax, but its own lines give ${money(expected)}.`,
    };
  if (!dec(invoice.taxable).plus(charged).equals(invoice.total))
    yield {
      kind: 'tax',
      code: 'total-wrong',
      message: `${money(invoice.taxable)} and ${money(charged)} tax do not make ${money(invoice.total)}.`,
    };
  const before = earlier.filter((other) => !other.isCreditNote);
  if (
    charged.isZero() &&
    !invoice.isCreditNote &&
    before.length >= 2 &&
    before.every((other) => other.hasTax)
  )
    yield {
      kind: 'tax',
      code: 'tax-stopped',
      message: 'This supplier always charged tax before, but not on this invoice.',
    };
}

/** Looks for things that a person should decide about. It never decides anything itself. */
export function findSignals(input: {
  country: Country;
  invoice: ReadInvoice;
  /** Invoices that the same supplier sent before. */
  earlier: readonly EarlierInvoice[];
  /** The bank account that a person confirmed for this supplier. */
  bankAccount: string | null;
  /** False when the file has a stamp that does not fit its content. Null when the country uses no stamp. */
  isStampValid?: boolean | null;
}): Signal[] {
  const { country, invoice, earlier } = input;
  const signals = [
    duplicate(invoice, earlier),
    ...bank(invoice, input.bankAccount),
    ...tax(country, invoice, earlier),
  ];
  if (input.isStampValid === false)
    signals.push({
      kind: 'stamp',
      code: 'stamp-invalid',
      message: 'The digital stamp does not fit this file. The file was changed, or it was never signed.',
    });
  return signals.filter((signal) => signal !== null);
}
