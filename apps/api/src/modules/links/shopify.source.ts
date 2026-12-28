import { dec, sum } from '@gulf/core';
import { safeRequest } from '../../common/safe-http.js';
import {
  type Source,
  type SourceBatch,
  SourceError,
  type SourceInvoice,
  type SourceLine,
  type SourceQuery,
} from './source.js';

export interface ShopifySettings {
  address: string;
  clientId: string;
  clientSecret: string;
  timeoutMs: number;
  allowInside: boolean;
}

/** Shopify supports each version for a year. Read its release notes before changing this one. */
const API_VERSION = '2026-10';
const ORDERS_AT_ONCE = 25;
const MAX_LINES = 100;

const MONEY = '{ shopMoney { amount } }';
export const ORDERS_QUERY = `query Orders($after: String, $first: Int!, $filter: String!) {
  shop { ianaTimezone }
  orders(first: $first, after: $after, query: $filter, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name processedAt updatedAt cancelledAt test taxesIncluded currencyCode
      currentTotalPriceSet ${MONEY}
      billingAddress { name company address1 address2 city zip countryCodeV2 }
      lineItems(first: ${MAX_LINES}) {
        pageInfo { hasNextPage }
        nodes {
          name quantity currentQuantity requiresShipping
          originalTotalSet ${MONEY}
          discountAllocations { allocatedAmountSet ${MONEY} }
          taxLines { rate }
        }
      }
      shippingLines(first: 10) {
        nodes { title isRemoved currentDiscountedPriceSet ${MONEY} taxLines { rate } }
      }
    }
  }
}`;

interface Money {
  shopMoney: { amount: string };
}
interface TaxLines {
  taxLines: { rate: number | null }[];
}
interface Order {
  id: string;
  name: string;
  processedAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  test: boolean;
  taxesIncluded: boolean;
  currencyCode: string;
  currentTotalPriceSet: Money;
  billingAddress: Record<
    'name' | 'company' | 'address1' | 'address2' | 'city' | 'zip' | 'countryCodeV2',
    string | null
  > | null;
  lineItems: {
    pageInfo: { hasNextPage: boolean };
    nodes: (TaxLines & {
      name: string;
      quantity: number;
      currentQuantity: number;
      requiresShipping: boolean;
      originalTotalSet: Money;
      discountAllocations: { allocatedAmountSet: Money }[];
    })[];
  };
  shippingLines: {
    nodes: (TaxLines & { title: string; isRemoved: boolean; currentDiscountedPriceSet: Money })[];
  };
}
interface OrdersAnswer {
  shop: { ianaTimezone: string };
  orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Order[] };
}

/** Reads orders through Shopify's Admin API. */
export class ShopifySource implements Source {
  private token: string | null = null;

  constructor(private readonly settings: ShopifySettings) {}

  private async post(path: string, headers: Record<string, string>, body: string) {
    const { address, timeoutMs, allowInside } = this.settings;
    const answer = await safeRequest(`${address}${path}`, {
      method: 'POST',
      headers,
      body,
      timeoutMs,
      allowInside,
    });
    if (answer.status === 429) throw new SourceError('Shopify wants us to wait. Try again in a minute.');
    let data: any = null;
    try {
      data = JSON.parse(answer.body);
    } catch {
      // An error page is not JSON. The status says enough.
    }
    return { status: answer.status, data };
  }

  /** The key of an app lives for a day, so each run asks for a new one. */
  private async logIn(): Promise<string> {
    const { status, data } = await this.post(
      '/admin/oauth/access_token',
      { 'content-type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.settings.clientId,
        client_secret: this.settings.clientSecret,
      }).toString(),
    );
    if (status !== 200 || typeof data?.access_token !== 'string')
      throw new SourceError(
        'Shopify refused the client ID and secret. The app and the shop must be in the same organization.',
      );
    return data.access_token as string;
  }

  private async ask<T>(query: string, variables: object = {}): Promise<T> {
    this.token ??= await this.logIn();
    const { status, data } = await this.post(
      `/admin/api/${API_VERSION}/graphql.json`,
      { 'content-type': 'application/json', 'x-shopify-access-token': this.token },
      JSON.stringify({ query, variables }),
    );
    const errors = (data?.errors ?? []) as { message?: string }[] | string;
    if (status === 200 && data?.data && errors.length === 0) return data.data as T;
    const why = typeof errors === 'string' ? errors : errors.map((error) => error.message).join(' ');
    throw new SourceError(`Shopify answered ${status}. ${why.slice(0, 300)}`.trim());
  }

  async test(): Promise<void> {
    await this.ask('query { orders(first: 1) { nodes { id } } }');
  }

  async read({ from, since, isKnown, limit }: SourceQuery): Promise<SourceBatch> {
    // Shopify joins filters with a space. Both must be true.
    const filter = [
      `processed_at:>=${from}`,
      ...(since ? [`updated_at:>='${since.toISOString()}'`] : []),
    ].join(' ');
    const invoices: SourceInvoice[] = [];
    let cursor = since;
    let after: string | null = null;
    for (;;) {
      const page: OrdersAnswer = await this.ask<OrdersAnswer>(ORDERS_QUERY, {
        after,
        first: ORDERS_AT_ONCE,
        filter,
      });
      for (const order of page.orders.nodes) {
        // Orders come in the order of their last change, so everything up to here is done.
        cursor = new Date(order.updatedAt);
        if (!order.test && !order.cancelledAt && !isKnown(order.id, cursor))
          invoices.push(this.toInvoice(order, page.shop.ianaTimezone));
      }
      after = page.orders.pageInfo.endCursor;
      const hasMore = page.orders.pageInfo.hasNextPage;
      if (!hasMore || invoices.length >= limit) return { invoices, cursor, hasMore };
    }
  }

  private toInvoice(order: Order, timeZone: string): SourceInvoice {
    const withoutTax = (amount: ReturnType<typeof dec>, { taxLines }: TaxLines) => {
      const taxRate = sum(taxLines.map((tax) => tax.rate ?? 0)).times(100);
      const net = order.taxesIncluded ? amount.div(taxRate.div(100).plus(1)) : amount;
      return { net: net.toFixed(2), taxRate: taxRate.toNumber() };
    };
    const lines: SourceLine[] = [
      ...order.lineItems.nodes
        .filter((line) => line.currentQuantity > 0)
        .map((line) => {
          const paid = dec(line.originalTotalSet.shopMoney.amount)
            .minus(sum(line.discountAllocations.map((one) => one.allocatedAmountSet.shopMoney.amount)))
            // Pieces that came back are not invoiced.
            .times(line.currentQuantity)
            .div(line.quantity);
          return {
            name: line.name.slice(0, 200),
            description: null,
            isService: !line.requiresShipping,
            unitCode: null,
            quantity: String(line.currentQuantity),
            unitPrice: null,
            ...withoutTax(paid, line),
          };
        }),
      ...order.shippingLines.nodes
        .filter((line) => !line.isRemoved && Number(line.currentDiscountedPriceSet.shopMoney.amount) > 0)
        .map((line) => ({
          name: line.title.slice(0, 200),
          description: null,
          isService: true,
          unitCode: null,
          quantity: '1',
          unitPrice: null,
          ...withoutTax(dec(line.currentDiscountedPriceSet.shopMoney.amount), line),
        })),
    ];
    const { billingAddress: address } = order;
    const name = address?.company || address?.name;
    return {
      externalId: order.id,
      number: order.name,
      changedAt: new Date(order.updatedAt),
      supplyDate: new Date(order.processedAt).toLocaleDateString('sv-SE', { timeZone }),
      dueDate: null,
      currency: order.currencyCode,
      orderReference: order.name,
      customer: name
        ? {
            isBusiness: Boolean(address?.company),
            name,
            taxNumber: null, // Shopify has no place for it on an address.
            email: null,
            street: address?.address1 ?? null,
            district: address?.address2 ?? null,
            city: address?.city ?? null,
            postalCode: address?.zip ?? null,
            country: address?.countryCodeV2 ?? null,
          }
        : null,
      lines,
      total: dec(order.currentTotalPriceSet.shopMoney.amount).toFixed(2),
      ...(order.lineItems.pageInfo.hasNextPage && {
        problem: `This order has more than ${MAX_LINES} lines. Import it with a CSV file.`,
      }),
      ...(lines.length === 0 && { problem: 'Nothing is left on this order.' }),
    };
  }
}
