import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, type ApiError } from '../api';
import { showDate, showMoney, showNumber, showPrice, showTime } from '../format';
import { FormError } from '../parts/fields';
import { PurchasingNav } from '../parts/Tabs';
import { useCanEdit, useSession } from '../session';
import type { OrderRow } from './PurchaseOrdersPage';
import { type Decision, DECISIONS } from './ReceivedPage';

interface Signal {
  id: string;
  kind: 'duplicate' | 'bank' | 'tax' | 'stamp';
  message: string;
  status: 'open' | 'fine' | 'problem';
  note: string | null;
  otherId: string | null;
  otherNumber: string | null;
  person: string | null;
}
interface ReceivedDetails {
  received: {
    id: string;
    supplierId: string;
    orderId: string | null;
    source: 'upload' | 'provider';
    type: 'invoice' | 'credit_note';
    number: string;
    issueDate: string;
    dueDate: string | null;
    currency: string;
    bankAccount: string | null;
    taxableTotal: string;
    taxTotal: string;
    grandTotal: string;
    differences: { kind: string; item: string | null; message: string }[];
    status: Decision;
    decisionNote: string | null;
    person: string | null;
    decidedAt: string | null;
    receivedAt: string;
  };
  file: { orderReference: string | null; seller: ReadParty; buyer: ReadParty | null };
  lines: {
    position: number;
    name: string;
    quantity: string;
    unitPrice: string;
    netAmount: string;
    taxRate: string | null;
    orderLine: number | null;
  }[];
  supplier: { id: string; legalName: string; bankAccount: string | null };
  signals: Signal[];
}
interface ReadParty {
  name: string;
  taxNumber: string | null;
  address: string;
}

export function ReceivedInvoicePage() {
  const { id = '' } = useParams();
  return <Received key={id} id={id} />;
}

function Received({ id }: { id: string }) {
  const canEdit = useCanEdit();
  const queries = useQueryClient();
  const [note, setNote] = useState('');
  const { data, error } = useQuery({
    queryKey: ['received', 'one', id],
    queryFn: () => api.get<ReceivedDetails>(`/received/${id}`),
  });
  const refresh = () =>
    Promise.all(
      ['received', 'purchase-orders', 'suppliers'].map((key) =>
        queries.invalidateQueries({ queryKey: [key] }),
      ),
    );
  const decide = useMutation<unknown, ApiError, 'approve' | 'refuse'>({
    mutationFn: (action) => api.post(`/received/${id}/${action}`, { note }),
    onSettled: refresh,
  });
  if (error) return <p className="notice bad">{error.message}</p>;
  if (!data) return <PurchasingNav />;
  const { received, file, lines, signals } = data;
  const isOpen = received.status === 'waiting';
  const undecided = signals.filter((signal) => signal.status !== 'fine').length;
  return (
    <>
      <PurchasingNav />
      <div className="title-row">
        <h1>
          {received.number}{' '}
          <span className={`status ${DECISIONS[received.status].tone}`}>
            {DECISIONS[received.status].label}
          </span>
        </h1>
        <a className="button" href={`/api/received/${id}/file`}>
          Download the original XML
        </a>
      </div>
      {signals.map((signal) => (
        <Warning key={signal.id} signal={signal} canDecide={isOpen && canEdit} onDone={refresh} />
      ))}
      <div className="two-columns">
        <article className="paper invoice">
          <h2>
            {received.type === 'credit_note' ? 'Credit note from a supplier' : 'Invoice from a supplier'}
          </h2>
          <dl className="facts">
            <dt>Issued</dt>
            <dd>{showDate(received.issueDate)}</dd>
            {received.dueDate && (
              <>
                <dt>Due</dt>
                <dd>{showDate(received.dueDate)}</dd>
              </>
            )}
            {file.orderReference && (
              <>
                <dt>Order</dt>
                <dd>{file.orderReference}</dd>
              </>
            )}
            {received.bankAccount && (
              <>
                <dt>Pay to</dt>
                <dd>{received.bankAccount}</dd>
              </>
            )}
          </dl>
          <div className="parties">
            <Party label="From" party={file.seller} />
            {file.buyer && <Party label="To" party={file.buyer} />}
          </div>
          <div className="table-frame">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="number">Quantity</th>
                  <th className="number">Price</th>
                  <th className="number">Tax</th>
                  <th className="number">Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.position}>
                    <td>
                      <bdi>{line.name}</bdi>
                      {received.orderId && !line.orderLine && <div className="second">Not on the order</div>}
                    </td>
                    <td className="number">{showNumber(line.quantity)}</td>
                    <td className="number">{showPrice(line.unitPrice)}</td>
                    <td className="number">{line.taxRate ? `${showNumber(line.taxRate)}%` : 'None'}</td>
                    <td className="number">{showMoney(line.netAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="totals">
            <dt>Without tax</dt>
            <dd>{showMoney(received.taxableTotal, received.currency)}</dd>
            <dt>Tax</dt>
            <dd>{showMoney(received.taxTotal, received.currency)}</dd>
            <dt className="grand">Total</dt>
            <dd className="grand">{showMoney(received.grandTotal, received.currency)}</dd>
          </dl>
        </article>
        <div className="side">
          <h2>Compared with the order</h2>
          <OrderChoice received={received} canEdit={isOpen && canEdit} onDone={refresh} />
          {received.differences.length === 0 ? (
            <p>
              <span className="status good">Matches</span> Items, quantities and prices fit the order.
            </p>
          ) : (
            <ul className="differences">
              {received.differences.map((one) => (
                <li key={one.message}>{one.message}</li>
              ))}
            </ul>
          )}
          <h2>Decision</h2>
          {isOpen && canEdit ? (
            <>
              <FormError error={decide.error} />
              <label className="field">
                Note
                <textarea
                  rows={3}
                  maxLength={500}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
              <p className="hint">Needed when you refuse, or when you approve an invoice with differences.</p>
              <div className="actions">
                <button
                  className="primary"
                  onClick={() => decide.mutate('approve')}
                  disabled={decide.isPending || undecided > 0}
                >
                  Approve
                </button>
                <button onClick={() => decide.mutate('refuse')} disabled={decide.isPending}>
                  Refuse
                </button>
              </div>
              {undecided > 0 && <p className="hint">Decide about each warning before you approve.</p>}
            </>
          ) : isOpen ? (
            <p>Nobody has decided yet.</p>
          ) : (
            <p>
              {DECISIONS[received.status].label} by {received.person}, {showTime(received.decidedAt!)}.{' '}
              {received.decisionNote}
            </p>
          )}
          <p className="second">
            {received.source === 'provider' ? 'The provider brought this' : 'This file was added'} on{' '}
            {showTime(received.receivedAt)}.
          </p>
        </div>
      </div>
    </>
  );
}

const Party = ({ label, party }: { label: string; party: ReadParty }) => (
  <div>
    <div className="second">{label}</div>
    <strong>
      <bdi>{party.name}</bdi>
    </strong>
    {party.taxNumber && <div>Tax number {party.taxNumber}</div>}
    <div>
      <bdi>{party.address}</bdi>
    </div>
  </div>
);

const TITLES = {
  duplicate: 'Could be a duplicate',
  bank: 'Check the bank account',
  tax: 'Unusual tax',
  stamp: 'The stamp is wrong',
};

function Warning({
  signal,
  canDecide,
  onDone,
}: {
  signal: Signal;
  canDecide: boolean;
  onDone: () => Promise<unknown>;
}) {
  const { role } = useSession();
  const [note, setNote] = useState('');
  const decide = useMutation<unknown, ApiError, boolean>({
    mutationFn: (isFine) => api.post(`/signals/${signal.id}/decide`, { isFine, note }),
    onSuccess: onDone,
  });
  const mayDecide = canDecide && (signal.kind !== 'bank' || role === 'owner');
  return (
    <section className={`warning ${signal.status}`}>
      <h2>{TITLES[signal.kind]}</h2>
      <p>
        {signal.message}{' '}
        {signal.otherId && (
          <Link to={`/purchasing/invoices/${signal.otherId}`}>Open {signal.otherNumber}</Link>
        )}
      </p>
      {signal.status !== 'open' && (
        <p className="second">
          {signal.person} says {signal.status === 'fine' ? 'this is fine' : 'this is a real problem'}:{' '}
          {signal.note}
        </p>
      )}
      {canDecide && !mayDecide && <p className="second">Only an owner can decide about bank details.</p>}
      {mayDecide && signal.status === 'open' && (
        <>
          <FormError error={decide.error} />
          <div className="actions">
            <input
              aria-label="How did you check it?"
              placeholder="How did you check it?"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <button onClick={() => decide.mutate(true)} disabled={!note.trim() || decide.isPending}>
              It is fine
            </button>
            <button onClick={() => decide.mutate(false)} disabled={!note.trim() || decide.isPending}>
              It is a real problem
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function OrderChoice({
  received,
  canEdit,
  onDone,
}: {
  received: ReceivedDetails['received'];
  canEdit: boolean;
  onDone: () => Promise<unknown>;
}) {
  const { data } = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => api.get<OrderRow[]>('/purchase-orders'),
  });
  const choose = useMutation<unknown, ApiError, string>({
    mutationFn: (orderId) => api.post(`/received/${received.id}/order`, { orderId }),
    onSuccess: onDone,
  });
  const orders = (data ?? []).filter(
    (order) => order.supplierId === received.supplierId && (!order.closedAt || order.id === received.orderId),
  );
  const chosen = orders.find((order) => order.id === received.orderId);
  return (
    <>
      <FormError error={choose.error} />
      {canEdit ? (
        <p>
          <select
            aria-label="Purchase order"
            value={received.orderId ?? ''}
            onChange={(event) => choose.mutate(event.target.value)}
          >
            <option value="">No order</option>
            {orders.map((order) => (
              <option key={order.id} value={order.id}>
                {order.number}, {showMoney(order.total, order.currency)}
              </option>
            ))}
          </select>{' '}
          {chosen && <Link to={`/purchasing/orders/${chosen.id}`}>Open the order</Link>}
        </p>
      ) : (
        chosen && (
          <p>
            <Link to={`/purchasing/orders/${chosen.id}`}>{chosen.number}</Link>
          </p>
        )
      )}
    </>
  );
}
