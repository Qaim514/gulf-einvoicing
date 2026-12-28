import { randomUUID } from 'node:crypto';
import { dec, localDateTime, money, sum } from '@gulf/core';
import { buildSchema, graphql } from 'graphql';

export const SHOPIFY_SECRET = 'demo-shopify-secret';

/** The part of Shopify's Admin API 2026-10 that the app uses, copied from its reference pages. */
const schema = buildSchema(`
  scalar DateTime
  scalar Decimal
  scalar CurrencyCode
  scalar CountryCode
  enum OrderSortKeys { CREATED_AT ID PROCESSED_AT UPDATED_AT }
  type PageInfo { hasNextPage: Boolean! endCursor: String }
  type MoneyV2 { amount: Decimal! currencyCode: CurrencyCode! }
  type MoneyBag { shopMoney: MoneyV2! presentmentMoney: MoneyV2! }
  type TaxLine { title: String! rate: Float ratePercentage: Float priceSet: MoneyBag! }
  type DiscountAllocation { allocatedAmountSet: MoneyBag! }
  type MailingAddress {
    name: String company: String address1: String address2: String city: String zip: String
    countryCodeV2: CountryCode
  }
  type LineItem {
    id: ID! name: String! quantity: Int! currentQuantity: Int! requiresShipping: Boolean!
    originalTotalSet: MoneyBag! discountAllocations: [DiscountAllocation!]!
    taxLines(first: Int): [TaxLine!]!
  }
  type LineItemConnection { nodes: [LineItem!]! pageInfo: PageInfo! }
  type ShippingLine {
    id: ID title: String! isRemoved: Boolean! currentDiscountedPriceSet: MoneyBag! taxLines: [TaxLine!]!
  }
  type ShippingLineConnection { nodes: [ShippingLine!]! pageInfo: PageInfo! }
  type Order {
    id: ID! name: String! processedAt: DateTime! updatedAt: DateTime! cancelledAt: DateTime
    test: Boolean! taxesIncluded: Boolean! currencyCode: CurrencyCode! currentTotalPriceSet: MoneyBag!
    billingAddress: MailingAddress
    lineItems(first: Int, after: String): LineItemConnection!
    shippingLines(first: Int, after: String, includeRemovals: Boolean = false): ShippingLineConnection!
  }
  type OrderConnection { nodes: [Order!]! pageInfo: PageInfo! }
  type Shop { name: String! ianaTimezone: String! }
  type Query {
    shop: Shop!
    orders(first: Int, after: String, query: String, sortKey: OrderSortKeys = PROCESSED_AT, reverse: Boolean = false): OrderConnection!
  }
`);

export interface NewShopifyOrder {
  /** A moment, such as 2026-12-28T10:00:00Z. */
  at?: string;
  updatedAt?: string;
  company?: string;
  buyer?: string;
  taxesIncluded?: boolean;
  test?: boolean;
  cancelled?: boolean;
  shipping?: string;
  lines: {
    name: string;
    quantity: number;
    price: string;
    discount?: string;
    /** Pieces that came back. */
    returned?: number;
    isService?: boolean;
    /** 0.15 for 15 percent. The normal rate of the country when empty. */
    rate?: number;
  }[];
}
interface Order {
  id: string;
  processedAt: string;
  updatedAt: string;
  [field: string]: unknown;
}

/** One shop with a few invented orders. */
export class ShopifyShop {
  orders: Order[] = [];
  readonly shop: { name: string; ianaTimezone: string };
  private readonly rate: number;
  private readonly currency: string;

  constructor(private readonly country: 'SA' | 'AE') {
    const isSaudi = country === 'SA';
    this.shop = { name: 'Demo shop', ianaTimezone: isSaudi ? 'Asia/Riyadh' : 'Asia/Dubai' };
    this.rate = isSaudi ? 0.15 : 0.05;
    this.currency = isSaudi ? 'SAR' : 'AED';
  }

  private bag(amount: string) {
    const value = { amount, currencyCode: this.currency };
    return { shopMoney: value, presentmentMoney: value };
  }

  private taxLines(rate: number, amount: string) {
    return [{ title: 'VAT', rate, ratePercentage: rate * 100, priceSet: this.bag(amount) }];
  }

  addOrder(input: NewShopifyOrder): Order {
    const { taxesIncluded = true, shipping } = input;
    const taxOf = (amount: string, rate: number) =>
      money(taxesIncluded ? dec(amount).minus(dec(amount).div(rate + 1)) : dec(amount).times(rate));
    const totals: string[] = [];
    const count = (amount: string, rate: number) =>
      totals.push(amount, ...(taxesIncluded ? [] : [taxOf(amount, rate)]));
    const lineItems = input.lines.map((line, index) => {
      const { rate = this.rate, discount = '0' } = line;
      const original = money(dec(line.price).times(line.quantity));
      const currentQuantity = line.quantity - (line.returned ?? 0);
      count(money(dec(original).minus(discount).times(currentQuantity).div(line.quantity)), rate);
      return {
        id: `gid://shopify/LineItem/${index + 1}`,
        name: line.name,
        quantity: line.quantity,
        currentQuantity,
        requiresShipping: !line.isService,
        originalTotalSet: this.bag(original),
        discountAllocations: line.discount ? [{ allocatedAmountSet: this.bag(line.discount) }] : [],
        taxLines: this.taxLines(rate, taxOf(money(dec(original).minus(discount)), rate)),
      };
    });
    if (shipping) count(shipping, this.rate);
    const at = input.at ?? new Date().toISOString();
    const number = 1001 + this.orders.length;
    const name = input.buyer ?? null;
    const order: Order = {
      id: `gid://shopify/Order/${number}`,
      name: `#${number}`,
      processedAt: at,
      updatedAt: input.updatedAt ?? at,
      cancelledAt: input.cancelled ? at : null,
      test: input.test ?? false,
      taxesIncluded,
      currencyCode: this.currency,
      currentTotalPriceSet: this.bag(money(sum(totals))),
      billingAddress:
        name || input.company
          ? {
              name,
              company: input.company ?? null,
              address1: this.country === 'SA' ? 'Tahlia Street' : 'Jumeirah Road',
              address2: null,
              city: this.country === 'SA' ? 'Jeddah' : 'Dubai',
              zip: this.country === 'SA' ? '23431' : null,
              countryCodeV2: this.country,
            }
          : null,
      lineItems: ({ first }: { first: number }) => page(lineItems, first),
      shippingLines: ({ first }: { first: number }) =>
        page(
          shipping
            ? [
                {
                  id: 'gid://shopify/ShippingLine/1',
                  title: 'Delivery',
                  isRemoved: false,
                  currentDiscountedPriceSet: this.bag(shipping),
                  taxLines: this.taxLines(this.rate, taxOf(shipping, this.rate)),
                },
              ]
            : [],
          first,
        ),
    };
    this.orders.push(order);
    return order;
  }

  query(source: string, variableValues: Record<string, unknown>) {
    return graphql({
      schema,
      source,
      variableValues,
      rootValue: {
        shop: this.shop,
        orders: (options: { first: number; after?: string; query?: string; sortKey: string }) => {
          const by = options.sortKey === 'UPDATED_AT' ? 'updatedAt' : 'processedAt';
          const found = this.orders
            .filter((order) => matches(order, options.query ?? ''))
            .toSorted((one, two) => Date.parse(one[by]) - Date.parse(two[by]));
          const start = options.after ? found.findIndex((order) => order.id === options.after) + 1 : 0;
          return page(found.slice(start), options.first);
        },
      },
    });
  }
}

function page<T extends { id: string }>(rows: T[], first: number) {
  const nodes = rows.slice(0, first);
  return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null } };
}
/** Understands filters such as updated_at:>='2026-12-28T10:00:00Z', with a space between them. */
function matches(order: Order, filter: string): boolean {
  return filter
    .split(' ')
    .filter(Boolean)
    .every((part) => {
      const [, name, moment] = /^(processed_at|updated_at):>='?([^']+)'?$/.exec(part) ?? [];
      if (!name || !moment) throw new Error(`The fake Shopify does not know the filter ${part}.`);
      return Date.parse(name === 'updated_at' ? order.updatedAt : order.processedAt) >= Date.parse(moment);
    });
}

/** Plays Shopify. The client ID says which shop it is. */
export class FakeShopify {
  readonly shops: Record<string, ShopifyShop> = {
    'demo-sa': demo(new ShopifyShop('SA')),
    'demo-ae': demo(new ShopifyShop('AE')),
  };
  private readonly tokens = new Map<string, ShopifyShop>();

  async answer(
    path: string,
    headers: { token?: string; type?: string },
    raw: string,
  ): Promise<{ status: number; body: unknown }> {
    if (path === '/admin/oauth/access_token') {
      const form = new URLSearchParams(headers.type === 'application/x-www-form-urlencoded' ? raw : '');
      const shop = this.shops[form.get('client_id') ?? ''];
      if (
        form.get('grant_type') !== 'client_credentials' ||
        form.get('client_secret') !== SHOPIFY_SECRET ||
        !shop
      )
        return { status: 400, body: { error: 'invalid_client' } };
      const token = `shpat_${randomUUID()}`;
      this.tokens.set(token, shop);
      return { status: 200, body: { access_token: token, scope: 'read_orders', expires_in: 86399 } };
    }
    if (path !== '/admin/api/2026-10/graphql.json') return { status: 404, body: { errors: 'Not Found' } };
    const shop = this.tokens.get(headers.token ?? '');
    if (!shop)
      return {
        status: 401,
        body: { errors: '[API] Invalid API key or access token (unrecognized login or wrong password)' },
      };
    const { query, variables } = JSON.parse(raw) as { query: string; variables: Record<string, unknown> };
    return { status: 200, body: await shop.query(query, variables) };
  }
}

function demo(shop: ShopifyShop): ShopifyShop {
  const isSaudi = shop.shop.ianaTimezone === 'Asia/Riyadh';
  const today = localDateTime(isSaudi ? 'SA' : 'AE', new Date()).date;
  const at = `${today}T00:00:00${isSaudi ? '+03:00' : '+04:00'}`;
  shop.addOrder({
    at,
    company: isSaudi ? 'Hijaz Coffee Company' : 'Marina Coffee LLC',
    buyer: 'Omar Said',
    shipping: '25.00',
    lines: [
      { name: 'Coffee beans 1 kg', quantity: 10, price: '89.00', discount: '50.00' },
      { name: 'Paper cups', quantity: 5, price: '19.99', returned: 2 },
    ],
  });
  shop.addOrder({
    at,
    buyer: 'Sara Ali',
    lines: [{ name: 'Coffee beans 1 kg', quantity: 1, price: '89.00' }],
  });
  shop.addOrder({ at, test: true, lines: [{ name: 'Coffee beans 1 kg', quantity: 1, price: '89.00' }] });
  return shop;
}
