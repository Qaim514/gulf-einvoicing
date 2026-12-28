import { secp256k1 } from '@noble/curves/secp256k1.js';
import type { Paired, ShopCertificate, ShopProduct, ShopState } from '@gulf/contracts';
import {
  buildSaudiXml,
  calculate,
  checkInvoice,
  FIRST_HASH,
  fromBase64,
  type InvoiceModel,
  localDateTime,
  sealSaudiXml,
  type Signer,
  taxRateFor,
  toBase64,
  utf8,
} from '@gulf/core/browser';

/** Everything this computer needs to sell without a server. */
export interface Shop {
  token: string;
  privateKey: Uint8Array;
  certificate: ShopCertificate;
  /** The newest answer of the server: our details, the products and the next counter it expects. */
  server: ShopState;
  /** How far this clock was ahead of the server's at that moment. */
  clockAheadMs: number;
  lastCounter: number;
  lastHash: string;
  lastSoldAt: string | null;
}
export interface Sale {
  counter: number;
  number: string;
  soldAt: string;
  lines: { name: string; quantity: string; unitPrice: string; net: string }[];
  taxable: string;
  tax: string;
  total: string;
  payment: Payment;
  qr: string;
  xml: string;
}
export interface CartItem {
  product: ShopProduct;
  quantity: number;
}
export type Payment = '10' | '48';
export interface TillView {
  shop: Shop | null;
  waiting: number;
  /** When the oldest waiting invoice must be with the authority. */
  sendBefore: Date | null;
  sales: Sale[];
}

/** A message for the person at the shop computer. */
export class TillError extends Error {}
/** The server was not reached. That is normal here. */
export class Offline extends Error {}

const HOURS_TO_SEND = 24;
const FILES_AT_ONCE = 10;
/** Sent invoices are safe on the server. The newest ones stay here, to print them again. */
const KEEP = 500;
const MAX_CLOCK_AHEAD_MS = 10 * 60_000;

const answer = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const saved = (work: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    work.oncomplete = () => resolve();
    work.onabort = () => reject(work.error ?? new Error('Not saved'));
  });

export const cartOf = (items: CartItem[], date: string) =>
  calculate(
    items.map(({ product, quantity }) => ({
      ...product,
      quantity: String(quantity),
      discountAmount: '0',
      taxRate: taxRateFor('SA', product.taxCategory, date),
    })),
  );

/**
 * The till of one shop computer. It keeps its key, its counter and its invoices in the
 * browser's own database, so it works without internet and after a restart.
 */
export class Till {
  private constructor(
    private readonly database: IDBDatabase,
    private readonly api: string,
  ) {}

  static async open(api: string, name = 'gulf-shop'): Promise<Till> {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('shop');
      request.result.createObjectStore('sales', { keyPath: 'counter' });
    };
    return new Till(await answer(request), api);
  }
  close(): void {
    this.database.close();
  }

  private write(): IDBTransaction {
    // "strict" waits for the disk, so a power cut after the receipt cannot lose the invoice.
    return this.database.transaction(['shop', 'sales'], 'readwrite', { durability: 'strict' });
  }
  private readShop = (work: IDBTransaction): Promise<Shop | undefined> =>
    answer<Shop | undefined>(work.objectStore('shop').get('shop'));

  async view(): Promise<TillView> {
    const work = this.database.transaction(['shop', 'sales']);
    const shop = await this.readShop(work);
    if (!shop) return { shop: null, waiting: 0, sendBefore: null, sales: [] };
    const sales = work.objectStore('sales');
    const oldest = await answer<Sale | undefined>(sales.get(shop.server.nextCounter));
    const newest = await answer<Sale[]>(sales.getAll(IDBKeyRange.lowerBound(shop.lastCounter - 19)));
    return {
      shop,
      waiting: Math.max(0, shop.lastCounter + 1 - shop.server.nextCounter),
      sendBefore: oldest ? new Date(Date.parse(oldest.soldAt) + HOURS_TO_SEND * 3_600_000) : null,
      sales: newest.reverse(),
    };
  }

  /** Makes a key on this computer. The server gets only the public half and answers with a certificate. */
  async pair(typed: string): Promise<void> {
    if ((await this.view()).shop) throw new TillError('This computer is already connected.');
    const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const privateKey = secp256k1.utils.randomSecretKey();
    const { token, certificate, state } = await this.post<Paired>('/shop/pair', {
      code,
      publicKey: toBase64(secp256k1.getPublicKey(privateKey, false)),
      proof: toBase64(secp256k1.sign(utf8(code), privateKey, { format: 'der' })),
    });
    const shop: Shop = {
      token,
      privateKey,
      certificate,
      server: state,
      clockAheadMs: Date.now() - Date.parse(state.now),
      lastCounter: 0,
      lastHash: FIRST_HASH,
      lastSoldAt: null,
    };
    const work = this.write();
    work.objectStore('shop').put(shop, 'shop');
    await saved(work);
  }

  /**
   * Signs one consumer invoice. The invoice and the new counter are saved together. Two windows
   * cannot take the same counter, because the browser lets only one of them write at a time.
   */
  async sell(items: CartItem[], payment: Payment, at = new Date()): Promise<Sale> {
    const now = new Date(Math.floor(at.getTime() / 1000) * 1000); // The file has no parts of a second.
    const work = this.write();
    const isSaved = saved(work);
    let sale: Sale;
    try {
      const shop = await this.readShop(work);
      if (!shop) throw new TillError('Connect this computer first.');
      const refusal = whyNot(shop, now);
      if (refusal) throw new TillError(refusal);
      const { signed, invoice } = sign(shop, items, payment, now);
      sale = {
        counter: invoice.counter!,
        number: invoice.number!,
        soldAt: now.toISOString(),
        lines: invoice.lines.map(({ name, quantity, unitPrice, netAmount }) => ({
          name,
          quantity,
          unitPrice,
          net: netAmount,
        })),
        taxable: invoice.totals.taxableTotal,
        tax: invoice.totals.taxTotal,
        total: invoice.totals.grandTotal,
        payment,
        qr: signed.qr,
        xml: signed.xml,
      };
      work.objectStore('sales').add(sale);
      work
        .objectStore('shop')
        .put({ ...shop, lastCounter: sale.counter, lastHash: signed.hash, lastSoldAt: sale.soldAt }, 'shop');
    } catch (error) {
      isSaved.catch(() => undefined);
      work.abort();
      throw error;
    }
    await isSaved;
    return sale;
  }

  /**
   * Sends what waits, the oldest first, and brings back new products and prices. The server says
   * which counter it expects next, so a lost answer or a repeated call does no harm.
   */
  sync(): Promise<void> {
    // Two windows of the same shop computer take turns.
    return navigator.locks ? navigator.locks.request('gulf-shop-sync', () => this.send()) : this.send();
  }

  private async send(): Promise<void> {
    for (;;) {
      const read = this.database.transaction(['shop', 'sales']);
      const shop = await this.readShop(read);
      if (!shop) return;
      const next = shop.server.nextCounter;
      const waiting = await answer<Sale[]>(
        read.objectStore('sales').getAll(IDBKeyRange.lowerBound(next), FILES_AT_ONCE),
      );
      const state = await this.post<ShopState>(
        '/shop/sales',
        { files: waiting.map((sale) => sale.xml) },
        shop.token,
      );
      const work = this.write();
      const newest = (await this.readShop(work))!;
      work
        .objectStore('shop')
        .put({ ...newest, server: state, clockAheadMs: Date.now() - Date.parse(state.now) }, 'shop');
      if (state.nextCounter > KEEP)
        work.objectStore('sales').delete(IDBKeyRange.upperBound(state.nextCounter - KEEP));
      await saved(work);
      if (state.problem || state.nextCounter > newest.lastCounter || state.nextCounter === next) return;
    }
  }

  private async post<T>(path: string, body: object, token?: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(this.api + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new Offline('No internet.');
    }
    const data = (await response.json().catch(() => null)) as { message?: string } | null;
    if (response.ok && data) return data as T;
    if (response.status >= 500 || !data) throw new Offline('The server does not answer.');
    throw new TillError(data.message ?? 'The server refused this.');
  }
}

/** Why this computer cannot sell right now, or null when it can. */
export function whyNot(shop: Shop, now = new Date()): string | null {
  if (shop.server.isStopped) return 'The owner stopped this shop computer.';
  if (shop.server.nextCounter > shop.lastCounter + 1)
    return 'The server has newer invoices of this shop computer. This is an old copy, so connect it again with a new code.';
  if (shop.clockAheadMs > MAX_CLOCK_AHEAD_MS)
    return 'The clock of this computer is ahead. Correct it, then go online once.';
  if (shop.lastSoldAt && now < new Date(shop.lastSoldAt))
    return 'The clock of this computer went back. Correct the date and time first.';
  if (shop.server.problem) return `The server did not take an invoice in. ${shop.server.problem}`;
  return null;
}

function sign(shop: Shop, items: CartItem[], payment: Payment, now: Date) {
  const { date, time } = localDateTime('SA', now);
  const counter = shop.lastCounter + 1;
  const { lines, totals } = cartOf(items, date);
  const invoice: InvoiceModel = {
    country: 'SA',
    type: 'invoice',
    buyerType: 'consumer',
    number: shop.server.numberPrefix + String(counter).padStart(6, '0'),
    uuid: crypto.randomUUID(),
    issueDate: date,
    issueTime: time,
    supplyDate: date,
    currency: 'SAR',
    exchangeRate: '1',
    paymentMeansCode: payment,
    seller: shop.server.seller,
    buyer: null,
    lines,
    totals,
    counter,
    previousHash: shop.lastHash,
  };
  const mistake = checkInvoice(invoice).find((finding) => finding.level === 'error');
  if (mistake) throw new TillError(mistake.message);
  const signer: Signer = {
    certificate: {
      ...shop.certificate,
      publicKey: fromBase64(shop.certificate.publicKey),
      signature: fromBase64(shop.certificate.signature),
    },
    sign: (bytes) => secp256k1.sign(bytes, shop.privateKey, { format: 'der' }),
  };
  return { invoice, signed: sealSaudiXml(buildSaudiXml(invoice), invoice, signer, now) };
}
