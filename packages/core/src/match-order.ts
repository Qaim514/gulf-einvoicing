import { dec, money, plain, sum } from './money.js';

export interface OrderLine {
  position: number;
  name: string;
  quantity: string;
  unitPrice: string;
}
export interface BilledLine {
  name: string;
  quantity: string;
  net: string;
}
export type OrderDifferenceKind = 'not_ordered' | 'price' | 'quantity' | 'currency';
export interface OrderDifference {
  kind: OrderDifferenceKind;
  item: string | null;
  ours: string | null;
  theirs: string | null;
  message: string;
}
export interface OrderMatch {
  /** For each line of the invoice, the position on the order, or null when nobody ordered it. */
  orderLines: (number | null)[];
  differences: OrderDifference[];
}

/** Two spellings of one name: other capitals, spaces, dashes and Arabic letter forms do not matter. */
const normal = (name: string): string =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Compares a supplier's invoice with the purchase order. Fewer pieces than ordered is not a
 * difference, because suppliers often deliver in parts. More pieces than are left is one.
 */
export function matchOrder(
  order: { currency: string; lines: readonly OrderLine[] },
  invoice: { currency: string; isCreditNote: boolean; lines: readonly BilledLine[] },
  /** What earlier invoices already billed, by position on the order. */
  billedBefore: ReadonlyMap<number, string> = new Map(),
): OrderMatch {
  const differences: OrderDifference[] = [];
  const free = new Set(order.lines);
  const byName = invoice.lines.map((line) =>
    order.lines.find((ordered) => normal(ordered.name) === normal(line.name)),
  );
  byName.forEach((ordered) => ordered && free.delete(ordered));
  // The supplier may use another name. Then the price must be the same, and only one line may fit.
  const found = invoice.lines.map((line, index) => {
    if (byName[index]) return byName[index];
    const fitting = [...free].filter((ordered) =>
      dec(money(dec(line.quantity).times(ordered.unitPrice))).equals(line.net),
    );
    if (fitting.length !== 1) return undefined;
    free.delete(fitting[0]!);
    return fitting[0];
  });

  if (invoice.currency !== order.currency)
    differences.push({
      kind: 'currency',
      item: null,
      ours: order.currency,
      theirs: invoice.currency,
      message: `The order is in ${order.currency}, but the invoice is in ${invoice.currency}.`,
    });
  invoice.lines.forEach((line, index) => {
    const ordered = found[index];
    if (!ordered) {
      differences.push({
        kind: 'not_ordered',
        item: line.name,
        ours: null,
        theirs: line.net,
        message: `${line.name} is not on the order.`,
      });
      return;
    }
    const expected = money(dec(line.quantity).times(ordered.unitPrice));
    if (!dec(line.net).equals(expected) && invoice.currency === order.currency) {
      const each = dec(line.quantity).isZero() ? dec(line.net) : dec(line.net).div(line.quantity);
      const isMore = dec(line.net).greaterThan(expected);
      differences.push({
        kind: 'price',
        item: ordered.name,
        ours: money(ordered.unitPrice),
        theirs: money(each),
        message: `${ordered.name} costs ${isMore ? 'more' : 'less'} than on the order: ${money(each)} instead of ${money(ordered.unitPrice)} each.`,
      });
    }
  });
  if (!invoice.isCreditNote)
    for (const ordered of order.lines) {
      const billed = sum(
        invoice.lines.filter((_, index) => found[index] === ordered).map((line) => line.quantity),
      );
      const left = dec(ordered.quantity).minus(billedBefore.get(ordered.position) ?? '0');
      if (billed.isZero() || billed.lessThanOrEqualTo(left)) continue;
      const remaining = plain(left.lessThan(0) ? 0 : left);
      differences.push({
        kind: 'quantity',
        item: ordered.name,
        ours: remaining,
        theirs: plain(billed),
        message:
          remaining === '0'
            ? `${ordered.name}: the invoice has ${plain(billed)}, but all ${plain(ordered.quantity)} on the order are already billed.`
            : `${ordered.name}: the invoice has ${plain(billed)}, but only ${remaining} of ${plain(ordered.quantity)} are still open on the order.`,
      });
    }
  return { orderLines: found.map((line) => line?.position ?? null), differences };
}
