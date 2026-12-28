import type { UNITS } from '@gulf/contracts';
import { dec, money, plain } from '@gulf/core';

export interface SourceCustomer {
  isBusiness: boolean;
  name: string;
  taxNumber: string | null;
  email: string | null;
  street: string | null;
  district: string | null;
  city: string | null;
  postalCode: string | null;
  country: string | null;
}
export interface SourceLine {
  name: string;
  description: string | null;
  isService: boolean;
  /** Empty when the other system does not say it. */
  unitCode: (typeof UNITS)[number]['code'] | null;
  quantity: string;
  /** For the whole line, after every discount and without tax. */
  net: string;
  /** For one piece without tax, before a discount. Empty when the other system does not say it. */
  unitPrice: string | null;
  /** In percent. */
  taxRate: number;
}
/** One invoice or order of another system, in the words of this app. */
export interface SourceInvoice {
  externalId: string;
  number: string;
  changedAt: Date;
  supplyDate: string;
  dueDate: string | null;
  currency: string;
  orderReference: string | null;
  customer: SourceCustomer | null;
  lines: SourceLine[];
  total: string;
  /** Why it cannot come in at all. */
  problem?: string;
  /** What a person must look at in the draft. */
  warning?: string;
}

export interface SourceQuery {
  /** Only invoices from this day on. */
  from: string;
  /** Only what changed after this moment. Empty the first time. */
  since: Date | null;
  /** True when this version of it was read before. */
  isKnown: (externalId: string, changedAt: Date) => boolean;
  limit: number;
}
export interface SourceBatch {
  invoices: SourceInvoice[];
  /** Everything that changed before this moment was read. */
  cursor: Date | null;
  hasMore: boolean;
}
/** Another system. Adding one means writing this and nothing else. */
export interface Source {
  /** Fails with a clear message when the address or the key is wrong. */
  test(): Promise<void>;
  read(query: SourceQuery): Promise<SourceBatch>;
}

/** The other system said no, or something that we cannot read. The message is safe to show. */
export class SourceError extends Error {}

/**
 * Our line is quantity × price − discount, and it must give exactly the amount of the other
 * system. When its price does not fit, the price is worked out from that amount.
 */
export function priceOf(line: Pick<SourceLine, 'quantity' | 'net' | 'unitPrice'>) {
  const net = dec(money(line.net));
  if (line.unitPrice !== null) {
    const price = dec(line.unitPrice).toDecimalPlaces(6);
    const discount = dec(money(price.times(line.quantity))).minus(net);
    if (!price.isNegative() && !discount.isNegative())
      return { unitPrice: plain(price), discountAmount: money(discount) };
  }
  return { unitPrice: plain(net.div(line.quantity).toDecimalPlaces(6)), discountAmount: '0.00' };
}
