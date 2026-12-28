import { dec, money, sum } from './money.js';
import type { Country, InvoiceLine, LineInput, TaxCategory, Totals } from './types.js';

export interface TaxGroup {
  category: TaxCategory;
  rate: string;
  taxable: string;
  tax: string;
  reasonCode: string | null;
}

/** Standard rates with the day each one began. The newest comes first. */
const STANDARD_RATES: Record<Country, { from: string; rate: string }[]> = {
  SA: [
    { from: '2020-07-01', rate: '15.00' },
    { from: '2018-01-01', rate: '5.00' },
  ],
  AE: [{ from: '2018-01-01', rate: '5.00' }],
};

export function taxRateFor(country: Country, category: TaxCategory, date: string): string {
  if (category !== 'S') return '0.00';
  const found = STANDARD_RATES[country].find((entry) => entry.from <= date);
  if (!found) throw new Error(`No standard tax rate for ${country} on ${date}`);
  return found.rate;
}

/** Tax is worked out once per rate on the summed lines, as both countries require. */
export function groupTax(
  lines: Pick<InvoiceLine, 'taxCategory' | 'taxRate' | 'netAmount' | 'taxReasonCode'>[],
): TaxGroup[] {
  const groups = new Map<string, typeof lines>();
  for (const line of lines) {
    const key = `${line.taxCategory}|${money(line.taxRate)}`;
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  return [...groups.values()].map((group) => {
    const first = group[0]!;
    const taxable = sum(group.map((line) => line.netAmount));
    return {
      category: first.taxCategory,
      rate: money(first.taxRate),
      taxable: money(taxable),
      tax: money(taxable.times(first.taxRate).div(100)),
      reasonCode: group.find((line) => line.taxReasonCode)?.taxReasonCode ?? null,
    };
  });
}

export function calculate(
  input: LineInput[],
  exchangeRate = '1',
): { lines: InvoiceLine[]; totals: Totals; groups: TaxGroup[] } {
  const lines = input.map((line): InvoiceLine => {
    const net = dec(money(dec(line.quantity).times(line.unitPrice).minus(line.discountAmount)));
    const tax = dec(money(net.times(line.taxRate).div(100)));
    return {
      ...line,
      netAmount: money(net),
      taxAmount: money(tax),
      taxAmountLocal: money(tax.times(exchangeRate)),
      totalAmountLocal: money(net.plus(tax).times(exchangeRate)),
    };
  });
  const groups = groupTax(lines);
  const taxable = sum(lines.map((line) => line.netAmount));
  const tax = sum(groups.map((group) => group.tax));
  const grand = taxable.plus(tax);
  return {
    lines,
    groups,
    totals: {
      lineTotal: money(taxable),
      discountTotal: '0.00',
      taxableTotal: money(taxable),
      taxTotal: money(tax),
      grandTotal: money(grand),
      taxTotalLocal: money(tax.times(exchangeRate)),
      grandTotalLocal: money(grand.times(exchangeRate)),
    },
  };
}
