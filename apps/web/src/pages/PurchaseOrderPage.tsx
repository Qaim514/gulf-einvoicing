import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type ApiError, fake } from '../api';
import { showDate, showNumber, showPrice, today } from '../format';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { PurchasingNav } from '../parts/Tabs';
import { useCanEdit, useSession } from '../session';
import type { Company } from '../types';
import { type Supplier, useSuppliers } from './SuppliersPage';

interface Order {
  id: string;
  supplierId: string;
  number: string;
  currency: string;
  orderDate: string;
  closedAt: string | null;
  lines: { position: number; name: string; quantity: string; unitPrice: string; billed: string }[];
}

export function PurchaseOrderPage() {
  const { id = '' } = useParams();
  const canEdit = useCanEdit();
  const queries = useQueryClient();
  const suppliers = useSuppliers();
  const { data: order, error } = useQuery({
    queryKey: ['purchase-orders', id],
    queryFn: () => api.get<Order>(`/purchase-orders/${id}`),
  });
  const change = useMutation<unknown, ApiError, 'open' | 'close'>({
    mutationFn: (action) => api.post(`/purchase-orders/${id}/${action}`),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['purchase-orders'] }),
  });
  if (error) return <p className="notice bad">{error.message}</p>;
  if (!order) return <PurchasingNav />;
  const supplier = suppliers.data?.find((one) => one.id === order.supplierId);
  const isUsed = order.lines.some((line) => Number(line.billed) !== 0);
  return (
    <>
      <PurchasingNav />
      <div className="title-row">
        <h1>
          {order.number} {order.closedAt && <span className="status">Closed</span>}
        </h1>
        {canEdit && (
          <div className="actions">
            <button onClick={() => change.mutate(order.closedAt ? 'open' : 'close')}>
              {order.closedAt ? 'Open again' : 'Close the order'}
            </button>
            {!isUsed && (
              <Link className="button" to={`/purchasing/orders/${id}/edit`}>
                Edit
              </Link>
            )}
          </div>
        )}
      </div>
      <FormError error={change.error} />
      <p>
        Ordered from <bdi>{supplier?.legalName}</bdi> on {showDate(order.orderDate)}, in {order.currency}.
      </p>
      <div className="table-frame">
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th className="number">Price</th>
              <th className="number">Ordered</th>
              <th className="number">Billed</th>
              <th className="number">Still open</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((line) => (
              <tr key={line.position}>
                <td>
                  <bdi>{line.name}</bdi>
                </td>
                <td className="number">{showPrice(line.unitPrice)}</td>
                <td className="number">{showNumber(line.quantity)}</td>
                <td className="number">{showNumber(line.billed)}</td>
                <td className="number">
                  {Math.max(0, Number(line.quantity) - Number(line.billed)).toLocaleString('en')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && supplier && <PlaySupplier order={order} supplier={supplier} />}
    </>
  );
}

const KINDS = [
  ['matching', 'A right invoice'],
  ['price', 'A higher price'],
  ['quantity', 'Too many pieces'],
  ['bank', 'A new bank account'],
  ['tax', 'The wrong tax rate'],
  ['again', 'The last one again'],
] as const;

/** The fake provider plays this supplier, so there is something to receive. */
function PlaySupplier({ order, supplier }: { order: Order; supplier: Supplier }) {
  const { country } = useSession();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const send = useMutation<string, ApiError, string>({
    mutationFn: async (kind) => {
      const buyer = await api.get<Company>('/company');
      const { number, xml } = await fake.supplierInvoice({ country, kind, buyer, seller: supplier, order });
      // In Saudi Arabia the supplier sends the file itself. In the UAE the provider has brought it already.
      if (xml) return (await api.post<{ id: string }>('/received', xml)).id;
      const found = await api.get<{ id: string }[]>(`/received?search=${encodeURIComponent(number)}`);
      return found[0]!.id;
    },
    onSuccess: async (receivedId) => {
      await queries.invalidateQueries({ queryKey: ['received'] });
      navigate(`/purchasing/invoices/${receivedId}`);
    },
  });
  return (
    <section>
      <h2>Play the supplier</h2>
      <p>The test provider makes an invoice for this order. Choose what it should be like.</p>
      <div className="actions">
        {KINDS.map(([kind, label]) => (
          <button key={kind} onClick={() => send.mutate(kind)} disabled={send.isPending}>
            {label}
          </button>
        ))}
      </div>
      <FormError error={send.error} />
    </section>
  );
}

export function PurchaseOrderFormPage() {
  const { id } = useParams();
  const { data } = useQuery({
    queryKey: ['purchase-orders', id],
    queryFn: () => api.get<Order>(`/purchase-orders/${id}`),
    enabled: !!id,
  });
  const suppliers = useSuppliers();
  if ((id && !data) || !suppliers.data) return <PurchasingNav />;
  return <OrderForm key={id ?? 'new'} order={data} suppliers={suppliers.data} />;
}

let nextKey = 0;
function OrderForm({ order, suppliers }: { order?: Order; suppliers: Supplier[] }) {
  const { country } = useSession();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [lines, setLines] = useState(() =>
    (order?.lines ?? [{ name: '', quantity: '1', unitPrice: '' }]).map(({ name, quantity, unitPrice }) => ({
      key: ++nextKey,
      name,
      quantity: showNumber(quantity),
      unitPrice: showNumber(unitPrice),
    })),
  );
  const save = useMutation<{ id: string }, ApiError, Record<string, string>>({
    mutationFn: ({ supplierId, number, currency, orderDate }) => {
      const body = {
        supplierId,
        number,
        currency,
        orderDate,
        lines: lines.map(({ key: _, ...line }) => line),
      };
      return order ? api.put(`/purchase-orders/${order.id}`, body) : api.post('/purchase-orders', body);
    },
    onSuccess: async ({ id }) => {
      await queries.invalidateQueries({ queryKey: ['purchase-orders'] });
      navigate(`/purchasing/orders/${id}`);
    },
  });
  const change = (key: number, name: string, value: string) =>
    setLines((now) => now.map((line) => (line.key === key ? { ...line, [name]: value } : line)));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(readForm(event.currentTarget));
  };
  return (
    <>
      <PurchasingNav />
      <form onSubmit={submit}>
        <h1>{order ? `Edit ${order.number}` : 'New order'}</h1>
        <FormError error={save.error} />
        {suppliers.length === 0 && (
          <p className="notice wait">
            <span>You need a supplier first.</span> <Link to="/purchasing/suppliers">Add one</Link>
          </p>
        )}
        <div className="grid">
          <SelectField
            name="supplierId"
            label="Supplier"
            defaultValue={order?.supplierId}
            options={suppliers.map((one) => ({ code: one.id, label: one.legalName }))}
            error={save.error}
          />
          <TextField
            name="number"
            label="Order number"
            required
            defaultValue={order?.number}
            error={save.error}
          />
          <TextField
            name="orderDate"
            label="Ordered on"
            type="date"
            defaultValue={order?.orderDate ?? today()}
            error={save.error}
          />
          <TextField
            name="currency"
            label="Currency"
            maxLength={3}
            required
            defaultValue={order?.currency ?? (country === 'SA' ? 'SAR' : 'AED')}
            error={save.error}
          />
        </div>
        <h2>Items</h2>
        {lines.map((line, index) => (
          <div className="order-line" key={line.key}>
            <TextField
              name={`name-${line.key}`}
              label="Item"
              required
              value={line.name}
              onChange={(event) => change(line.key, 'name', event.target.value)}
              error={save.error}
              errorName={`lines.${index}.name`}
            />
            <TextField
              name={`quantity-${line.key}`}
              label="Quantity"
              inputMode="decimal"
              required
              value={line.quantity}
              onChange={(event) => change(line.key, 'quantity', event.target.value)}
              error={save.error}
              errorName={`lines.${index}.quantity`}
            />
            <TextField
              name={`unitPrice-${line.key}`}
              label="Price without tax"
              inputMode="decimal"
              required
              value={line.unitPrice}
              onChange={(event) => change(line.key, 'unitPrice', event.target.value)}
              error={save.error}
              errorName={`lines.${index}.unitPrice`}
            />
            {lines.length > 1 && (
              <button type="button" onClick={() => setLines(lines.filter((one) => one.key !== line.key))}>
                Remove
              </button>
            )}
          </div>
        ))}
        <div className="actions">
          <button
            type="button"
            onClick={() => setLines([...lines, { key: ++nextKey, name: '', quantity: '1', unitPrice: '' }])}
          >
            Add item
          </button>
          <button className="primary" disabled={save.isPending || suppliers.length === 0}>
            Save order
          </button>
        </div>
      </form>
    </>
  );
}
