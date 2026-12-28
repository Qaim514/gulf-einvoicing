import type {
  CreditNoteInput,
  CustomerInput,
  InvoiceInput,
  ProductInput,
  WebhookEvent,
} from '@gulf/contracts';

export { verifyWebhook } from './webhook.js';
export type { CreditNoteInput, CustomerInput, InvoiceInput, ProductInput, WebhookEvent };

export type InvoiceStatus = 'draft' | 'issued' | 'accepted' | 'rejected';
export interface Finding {
  code: string;
  level: 'error' | 'warning';
  field: string;
  message: string;
}
export interface InvoiceDetails {
  invoice: {
    id: string;
    number: string | null;
    status: InvoiceStatus;
    type: 'invoice' | 'credit_note';
    currency: string;
    taxTotal: string;
    grandTotal: string;
    [field: string]: unknown;
  };
  /** Why it was rejected, or what to fix before sending. */
  problems: { ruleCode: string; level: 'error' | 'warning'; message: string; source: string }[];
  documents: { id: string; uuid: string; hash: string | null; counter: string | null }[];
}
export interface Issued {
  id: string;
  number: string;
  status: 'issued';
  documentId: string;
  uuid: string;
  counter: number | null;
}
export interface InvoicePage {
  total: number;
  page: number;
  pageSize: number;
  items: { id: string; number: string | null; status: InvoiceStatus; grandTotal: string; currency: string }[];
}
export interface InvoiceFilter {
  search?: string;
  status?: InvoiceStatus;
  type?: 'invoice' | 'credit_note';
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}
export interface GulfOptions {
  /** Starts with gk_test_ or gk_live_. Keep it on your server, never in a web page. */
  apiKey: string;
  /** For example https://invoices.example.com/api */
  baseUrl: string;
  timeoutMs?: number;
  /** How often to try again when the server does not answer. */
  retries?: number;
  /** The first wait before trying again. Each next wait is twice as long. */
  retryWaitMs?: number;
  fetch?: typeof fetch;
}

/** The server said no. `problems` names wrong fields and `findings` names broken invoice rules. */
export class GulfError extends Error {
  constructor(
    /** The HTTP status, or 0 when nobody answered. */
    readonly status: number,
    message: string,
    readonly problems: { field: string; message: string }[] = [],
    readonly findings: Finding[] = [],
  ) {
    super(message);
    this.name = 'GulfError';
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class GulfClient {
  private readonly options: Required<GulfOptions>;

  constructor(options: GulfOptions) {
    this.options = {
      timeoutMs: 30_000,
      retries: 3,
      retryWaitMs: 500,
      fetch: globalThis.fetch,
      ...options,
      baseUrl: options.baseUrl.replace(/\/+$/, ''),
    };
  }

  readonly customers = {
    create: (customer: CustomerInput) => this.call<{ id: string }>('POST', '/customers', { body: customer }),
    list: (search = '') =>
      this.call<{ id: string; legalName: string; taxNumber: string | null }[]>(
        'GET',
        `/customers?${new URLSearchParams({ search })}`,
      ),
  };
  readonly products = {
    create: (product: ProductInput) => this.call<{ id: string }>('POST', '/products', { body: product }),
    list: (search = '') =>
      this.call<{ id: string; name: string; unitPrice: string }[]>(
        'GET',
        `/products?${new URLSearchParams({ search })}`,
      ),
  };
  readonly invoices = {
    /** Saves a draft. With your own key, for example your order number, a repeated call makes no second draft. */
    create: (invoice: InvoiceInput, key: string = crypto.randomUUID()) =>
      this.call<{ id: string }>('POST', '/invoices', { body: invoice, key }),
    get: (id: string) => this.call<InvoiceDetails>('GET', `/invoices/${id}`),
    list: (filter: InvoiceFilter = {}) => {
      const query = Object.entries(filter).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, String(value)] as [string, string]],
      );
      return this.call<InvoicePage>('GET', `/invoices?${new URLSearchParams(query)}`);
    },
    /** Finds every mistake without sending anything. */
    check: (id: string) => this.call<{ ok: boolean; findings: Finding[] }>('POST', `/invoices/${id}/check`),
    /** Gives the invoice its number and sends it. The answer of the authority comes later. */
    issue: (id: string, key: string = `issue ${id}`) =>
      this.call<Issued>('POST', `/invoices/${id}/issue`, { key }),
    /** Makes a draft that corrects an accepted invoice. Issue it like an invoice. */
    credit: (id: string, note: CreditNoteInput, key: string = crypto.randomUUID()) =>
      this.call<{ id: string }>('POST', `/invoices/${id}/credit-notes`, { body: note, key }),
    /** Waits until the authority accepted or rejected the invoice. A webhook is better for many invoices. */
    waitUntilDone: async (id: string, timeoutMs = 60_000): Promise<InvoiceDetails> => {
      const end = Date.now() + timeoutMs;
      for (let wait = 250; ; wait = Math.min(wait * 2, 5_000)) {
        const details = await this.invoices.get(id);
        if (details.invoice.status !== 'issued') return details;
        if (Date.now() + wait > end)
          throw new GulfError(
            0,
            `No answer for invoice ${details.invoice.number} yet. It is still being sent.`,
          );
        await sleep(wait);
      }
    },
  };
  readonly documents = {
    /** The official file, exactly as it was sent. */
    xml: (id: string) => this.call<string>('GET', `/documents/${id}/xml`),
  };

  /**
   * Tries again only when that is safe: reading, or a request with a key that the server
   * recognizes. Anything else could happen twice.
   */
  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    { body, key }: { body?: unknown; key?: string } = {},
  ): Promise<T> {
    const { apiKey, baseUrl, timeoutMs, retries, retryWaitMs, fetch } = this.options;
    const canRepeat = method === 'GET' || key !== undefined;
    for (let round = 0; ; round += 1) {
      const isLast = !canRepeat || round >= retries;
      let response: Response | null = null;
      let reason = '';
      try {
        response = await fetch(baseUrl + path, {
          method,
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            authorization: `Bearer ${apiKey}`,
            ...(method === 'POST' && { 'content-type': 'application/json' }),
            ...(key !== undefined && { 'idempotency-key': key }),
          },
          ...(method === 'POST' && { body: JSON.stringify(body ?? {}) }),
        });
        const text = await response.text();
        const isJson = response.headers.get('content-type')?.includes('application/json');
        const data = isJson && text ? JSON.parse(text) : text;
        if (response.ok) return data as T;
        if (response.status < 500 && response.status !== 429)
          throw new GulfError(response.status, data.message ?? text, data.problems, data.findings);
        reason = data.message ?? `The server answered with ${response.status}.`;
      } catch (error) {
        if (error instanceof GulfError) throw error;
        reason = `The server does not answer. ${error instanceof Error ? error.message : String(error)}`;
      }
      if (isLast) throw new GulfError(response?.status ?? 0, reason);
      await sleep(retryWaitMs * 2 ** round);
    }
  }
}
