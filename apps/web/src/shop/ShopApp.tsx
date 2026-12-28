import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { dec, localDateTime, money } from '@gulf/core/browser';
import type { ShopProduct } from '@gulf/contracts';
import { showMoney, showTime } from '../format';
import { Receipt } from './Receipt';
import {
  cartOf,
  Offline,
  type Payment,
  type Sale,
  type Till,
  TillError,
  type TillView,
  whyNot,
} from './till';

const SYNC_EVERY_MS = 15_000;
/** Time left before a waiting invoice becomes urgent. */
const URGENT_MS = 4 * 3_600_000;

const messageOf = (error: unknown): string => {
  if (error instanceof TillError || error instanceof Offline) return error.message;
  return 'This computer could not save the invoice, so nothing was sold. Try again.';
};

export function ShopApp({ till }: { till: Till }) {
  const [view, setView] = useState<TillView | null>(null);
  const [isOnline, setIsOnline] = useState<boolean | null>(null);
  const refresh = useCallback(async () => setView(await till.view()), [till]);
  const sync = useCallback(async () => {
    try {
      await till.sync();
      setIsOnline(true);
    } catch (error) {
      if (!(error instanceof Offline)) console.error(error);
      setIsOnline(false);
    }
    await refresh();
  }, [till, refresh]);

  useEffect(() => {
    void refresh().then(sync);
    const timer = setInterval(sync, SYNC_EVERY_MS);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, [refresh, sync]);

  if (!view) return null;
  if (!view.shop) return <Connect till={till} onDone={sync} />;
  return (
    <>
      <header className="top-bar shop-bar">
        <span className="brand">
          <bdi>{view.shop.server.company}</bdi>
          <span className="shop-name">
            <bdi>{view.shop.server.name}</bdi>
          </span>
        </span>
        <SendState view={view} isOnline={isOnline} />
      </header>
      <main className="shop">
        <Counter
          till={till}
          view={view}
          onSold={async () => {
            await refresh();
            void sync();
          }}
        />
      </main>
    </>
  );
}

function SendState({ view, isOnline }: { view: TillView; isOnline: boolean | null }) {
  const { waiting, sendBefore } = view;
  const isUrgent = sendBefore !== null && sendBefore.getTime() - Date.now() < URGENT_MS;
  return (
    <p className="send-state" role="status">
      {isOnline !== null && (
        <span className={`status ${isOnline ? 'good' : 'wait'}`}>{isOnline ? 'Online' : 'No internet'}</span>
      )}
      {waiting === 0 ? (
        <span>Every invoice is sent.</span>
      ) : (
        <span className={isUrgent ? 'urgent' : undefined}>
          {waiting} {waiting === 1 ? 'invoice waits' : 'invoices wait'} on this computer. Go online before{' '}
          {showTime(sendBefore!.toISOString())}.
        </span>
      )}
    </p>
  );
}

function Connect({ till, onDone }: { till: Till; onDone: () => Promise<void> }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code'));
    setIsBusy(true);
    try {
      await till.pair(code);
      await onDone();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setIsBusy(false);
    }
  };
  return (
    <main className="connect-shop">
      <h1>Connect this shop computer</h1>
      <p>
        An owner gets a code in the app under Connect, Shop computers. After that, this computer sells without
        internet too.
      </p>
      {problem && (
        <p className="notice bad" role="alert">
          {problem}
        </p>
      )}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="code">Code</label>
          <input
            id="code"
            name="code"
            required
            autoComplete="off"
            autoCapitalize="characters"
            placeholder="ABCDE-23456"
          />
        </div>
        <button className="primary" disabled={isBusy}>
          {isBusy ? 'Making a key' : 'Connect'}
        </button>
      </form>
    </main>
  );
}

/** Products on one side, the open sale on the other. */
function Counter({ till, view, onSold }: { till: Till; view: TillView; onSold: () => Promise<void> }) {
  const { products } = view.shop!.server;
  const [cart, setCart] = useState<Map<string, number>>(new Map());
  const [receipt, setReceipt] = useState<Sale | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const today = localDateTime('SA', new Date()).date;
  const items = products.flatMap((product) => {
    const quantity = cart.get(product.id);
    return quantity ? [{ product, quantity }] : [];
  });
  const { totals } = cartOf(items, today);
  const refusal = whyNot(view.shop!);
  const change = (product: ShopProduct, by: number) =>
    setCart((old) => new Map(old).set(product.id, Math.max(0, (old.get(product.id) ?? 0) + by)));

  const sell = async (payment: Payment) => {
    setIsBusy(true);
    setProblem(null);
    try {
      setReceipt(await till.sell(items, payment));
      setCart(new Map());
      await onSold();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setIsBusy(false);
    }
  };
  const withTax = (product: ShopProduct) => cartOf([{ product, quantity: 1 }], today).totals.grandTotal;

  return (
    <>
      {refusal && (
        <p className="notice bad" role="alert">
          {refusal}
        </p>
      )}
      <div className="counter">
        <section aria-label="Products">
          {products.length === 0 ? (
            <p className="empty-list">No products yet. Add them in the app, then go online here.</p>
          ) : (
            <ul className="shelf">
              {products.map((product) => (
                <li key={product.id}>
                  <button onClick={() => change(product, 1)}>
                    <bdi>{product.name}</bdi>
                    <strong>{showMoney(withTax(product))}</strong>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Sold sales={view.sales} next={view.shop!.server.nextCounter} onOpen={setReceipt} />
        </section>
        <section className="paper sale" aria-label="This sale">
          <h2>This sale</h2>
          {items.length === 0 ? (
            <p className="empty-list">Choose a product to start.</p>
          ) : (
            <ul className="plain-list">
              {items.map(({ product, quantity }) => (
                <li key={product.id}>
                  <bdi>{product.name}</bdi>
                  <span className="amount">{showMoney(money(dec(product.unitPrice).times(quantity)))}</span>
                  <span className="quantity">
                    <button aria-label={`One ${product.name} less`} onClick={() => change(product, -1)}>
                      −
                    </button>
                    <span>{quantity}</span>
                    <button aria-label={`One ${product.name} more`} onClick={() => change(product, 1)}>
                      +
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <dl className="totals">
            <dt>Without tax</dt>
            <dd>{showMoney(totals.taxableTotal)}</dd>
            <dt>Tax</dt>
            <dd>{showMoney(totals.taxTotal)}</dd>
            <dt className="grand">Total</dt>
            <dd className="grand">{showMoney(totals.grandTotal, 'SAR')}</dd>
          </dl>
          {problem && (
            <p className="notice bad" role="alert">
              {problem}
            </p>
          )}
          <div className="pay">
            <button
              className="primary"
              disabled={isBusy || !!refusal || items.length === 0}
              onClick={() => sell('10')}
            >
              Paid in cash
            </button>
            <button
              className="primary"
              disabled={isBusy || !!refusal || items.length === 0}
              onClick={() => sell('48')}
            >
              Paid by card
            </button>
          </div>
        </section>
      </div>
      {receipt && <Receipt sale={receipt} shop={view.shop!} onClose={() => setReceipt(null)} />}
    </>
  );
}

function Sold({ sales, next, onOpen }: { sales: Sale[]; next: number; onOpen: (sale: Sale) => void }) {
  if (sales.length === 0) return null;
  return (
    <>
      <h2>Sold here</h2>
      <div className="table-frame">
        <table>
          <thead>
            <tr>
              <th>Number</th>
              <th>Time</th>
              <th className="number">Total</th>
              <th>Sending</th>
            </tr>
          </thead>
          <tbody>
            {sales.map((sale) => (
              <tr key={sale.counter}>
                <td>
                  <button className="link" onClick={() => onOpen(sale)}>
                    {sale.number}
                  </button>
                </td>
                <td className="nowrap">{showTime(sale.soldAt)}</td>
                <td className="number">{showMoney(sale.total)}</td>
                <td>
                  {sale.counter < next ? (
                    <span className="status good">Sent</span>
                  ) : (
                    <span className="status wait">Waits here</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
