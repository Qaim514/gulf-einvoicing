import { PAYMENT_MEANS, UNITS } from '@gulf/contracts';
import {
  calculate,
  type Country,
  LOCAL_CURRENCY,
  TAX_REASONS,
  type TaxCategory,
  taxRateFor,
} from '@gulf/core/browser';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type ApiError } from '../api';
import { showMoney, showNumber, today } from '../format';
import { useBranches } from '../parts/Branches';
import { FormError, SelectField, TextField } from '../parts/fields';
import { useSession } from '../session';
import type { Customer, Details, Product } from '../types';

interface DraftLine {
  key: number;
  productId: string;
  kind: 'goods' | 'service';
  name: string;
  description: string;
  unitCode: string;
  classificationCode: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxCategory: TaxCategory;
  taxReasonCode: string;
}
interface Draft {
  branchId: string;
  customerId: string;
  buyerType: 'business' | 'consumer';
  currency: string;
  exchangeRate: string;
  supplyDate: string;
  dueDate: string;
  paymentMeansCode: string;
  note: string;
  orderReference: string;
  lines: DraftLine[];
}

const TAX_TYPES: { code: TaxCategory; label: string }[] = [
  { code: 'S', label: 'Standard' },
  { code: 'Z', label: 'Zero-rated' },
  { code: 'E', label: 'Exempt' },
  { code: 'O', label: 'Out of scope' },
];
let nextKey = 0;
const emptyLine = (): DraftLine => ({
  key: ++nextKey,
  productId: '',
  kind: 'service',
  name: '',
  description: '',
  unitCode: 'H87',
  classificationCode: '',
  quantity: '1',
  unitPrice: '',
  discountAmount: '',
  taxCategory: 'S',
  taxReasonCode: '',
});

function toDraft({ invoice, lines }: Details): Draft {
  return {
    branchId: invoice.branchId,
    customerId: invoice.customerId ?? '',
    buyerType: invoice.buyerType,
    currency: invoice.currency,
    exchangeRate: showNumber(invoice.exchangeRate),
    supplyDate: invoice.supplyDate ?? '',
    dueDate: invoice.dueDate ?? '',
    paymentMeansCode: invoice.paymentMeansCode ?? '',
    note: invoice.note ?? '',
    orderReference: invoice.orderReference ?? '',
    lines: lines.map((line) => ({
      key: ++nextKey,
      productId: line.productId ?? '',
      kind: line.kind,
      name: line.name,
      description: line.description ?? '',
      unitCode: line.unitCode,
      classificationCode: line.classificationCode ?? '',
      quantity: showNumber(line.quantity),
      unitPrice: showNumber(line.unitPrice),
      discountAmount: Number(line.discountAmount) ? showNumber(line.discountAmount) : '',
      taxCategory: line.taxCategory,
      taxReasonCode: line.taxReasonCode ?? '',
    })),
  };
}

export function InvoiceFormPage() {
  const { id } = useParams();
  const { country } = useSession();
  const saved = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => api.get<Details>(`/invoices/${id}`),
    enabled: !!id,
  });
  if (id && !saved.data) return saved.error ? <p className="notice bad">{saved.error.message}</p> : null;
  const start: Draft = saved.data
    ? toDraft(saved.data)
    : {
        branchId: '',
        customerId: '',
        buyerType: 'business',
        currency: LOCAL_CURRENCY[country],
        exchangeRate: '1',
        supplyDate: today(),
        dueDate: '',
        paymentMeansCode: '',
        note: '',
        orderReference: '',
        lines: [emptyLine()],
      };
  return <InvoiceForm key={id ?? 'new'} id={id} start={start} country={country} saved={saved.data} />;
}

/** Totals while typing. The server works them out again when it saves. */
function preview(draft: Draft, country: Country) {
  const isNumber = (value: string) => /^\d+(\.\d+)?$/.test(value);
  const lines = draft.lines.filter((line) => isNumber(line.quantity) && isNumber(line.unitPrice));
  return calculate(
    lines.map((line) => ({
      ...line,
      discountAmount: isNumber(line.discountAmount) ? line.discountAmount : '0',
      taxRate: taxRateFor(country, line.taxCategory, draft.supplyDate || today()),
    })),
  ).totals;
}

function InvoiceForm({
  id,
  start,
  country,
  saved,
}: {
  id?: string;
  start: Draft;
  country: Country;
  saved?: Details;
}) {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [draft, setDraft] = useState(start);
  const saveKey = useRef(crypto.randomUUID());
  const customers = useQuery({
    queryKey: ['customers', ''],
    queryFn: () => api.get<Customer[]>('/customers'),
  });
  const products = useQuery({ queryKey: ['products', ''], queryFn: () => api.get<Product[]>('/products') });
  const branches = useBranches();
  const isCredit = saved?.invoice.type === 'credit_note';

  const save = useMutation<{ id: string }, ApiError>({
    mutationFn: () => {
      const body = {
        ...draft,
        // An untouched empty line is not a line yet.
        lines: draft.lines
          .filter((line) => line.name || line.unitPrice)
          .map(({ key: _, ...line }) => ({
            ...line,
            unitPrice: line.unitPrice || '0',
            discountAmount: line.discountAmount || '0',
          })),
      };
      return id
        ? api.put(`/invoices/${id}`, body)
        : api.post('/invoices', body, { 'idempotency-key': saveKey.current });
    },
    onSuccess: async (answer) => {
      await queries.invalidateQueries({ queryKey: ['invoice', answer.id] });
      navigate(`/invoices/${answer.id}`);
    },
    onError: () => (saveKey.current = crypto.randomUUID()),
  });
  const error = save.error;
  const change = (values: Partial<Draft>) => setDraft((now) => ({ ...now, ...values }));
  const changeLine = (key: number, values: Partial<DraftLine>) =>
    setDraft((now) => ({
      ...now,
      lines: now.lines.map((line) => (line.key === key ? { ...line, ...values } : line)),
    }));
  const pickProduct = (key: number, productId: string) => {
    const product = products.data?.find((one) => one.id === productId);
    changeLine(
      key,
      product
        ? {
            productId,
            kind: product.kind,
            name: product.name,
            description: product.description ?? '',
            unitCode: product.unitCode,
            unitPrice: showNumber(product.unitPrice),
            taxCategory: product.taxCategory,
            taxReasonCode: product.taxReasonCode ?? '',
            classificationCode: product.classificationCode ?? '',
          }
        : { productId: '' },
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };
  const text = (name: keyof Omit<Draft, 'lines' | 'buyerType'>) => ({
    name,
    value: draft[name],
    onChange: (event: { target: { value: string } }) => change({ [name]: event.target.value }),
    error,
  });
  const totals = preview(draft, country);
  const isForeign = draft.currency !== LOCAL_CURRENCY[country];

  return (
    <form onSubmit={submit} noValidate>
      <h1>
        {!id
          ? 'New invoice'
          : saved?.invoice.number
            ? `Fix ${saved.invoice.number}`
            : isCredit
              ? 'Edit credit note'
              : 'Edit draft'}
      </h1>
      <FormError error={error} />
      <fieldset disabled={isCredit}>
        <legend>Customer</legend>
        <div className="grid">
          {(branches.data?.length ?? 0) > 1 && (
            <SelectField
              {...text('branchId')}
              label="Branch"
              value={draft.branchId || branches.data!.find((one) => one.isMain)?.id}
              options={branches.data!.map((one) => ({ code: one.id, label: one.name }))}
              disabled={!!saved && saved.invoice.status !== 'draft'}
            />
          )}
          <SelectField
            name="buyerType"
            label="Sell to"
            options={[
              { code: 'business', label: 'A business' },
              { code: 'consumer', label: 'A consumer' },
            ]}
            value={draft.buyerType}
            onChange={(event) => change({ buyerType: event.target.value as Draft['buyerType'] })}
          />
          <SelectField
            {...text('customerId')}
            label="Customer"
            empty={draft.buyerType === 'consumer' ? 'No name on the invoice' : 'Choose one'}
            options={(customers.data ?? []).map((one) => ({ code: one.id, label: one.legalName }))}
          />
        </div>
        {customers.data?.length === 0 && (
          <p className="hint">
            You have no customers yet. <Link to="/customers">Add a customer</Link>
          </p>
        )}
      </fieldset>
      <fieldset>
        <legend>Dates and payment</legend>
        <div className="grid">
          <TextField {...text('supplyDate')} type="date" label="Supply date" />
          <TextField {...text('dueDate')} type="date" label="Due date" />
          <SelectField
            {...text('paymentMeansCode')}
            label="Payment type"
            options={PAYMENT_MEANS}
            empty="Choose one"
          />
          <TextField {...text('currency')} label="Currency" maxLength={3} disabled={isCredit} />
          {isForeign && (
            <TextField
              {...text('exchangeRate')}
              label={`1 ${draft.currency} in ${LOCAL_CURRENCY[country]}`}
              inputMode="decimal"
              disabled={isCredit}
            />
          )}
        </div>
      </fieldset>
      <fieldset>
        <legend>Lines</legend>
        {draft.lines.map((line, index) => {
          const reasons = TAX_REASONS[country].filter((reason) => reason.category === line.taxCategory);
          const field = (name: keyof Omit<DraftLine, 'key'>) => ({
            name: `lines.${index}.${name}`,
            value: line[name],
            onChange: (event: { target: { value: string } }) =>
              changeLine(line.key, { [name]: event.target.value }),
            error,
          });
          return (
            <div className="line-editor" key={line.key} role="group" aria-label={`Line ${index + 1}`}>
              <SelectField
                name="product"
                label="Product"
                empty="Write it yourself"
                value={line.productId}
                options={(products.data ?? []).map((one) => ({ code: one.id, label: one.name }))}
                onChange={(event) => pickProduct(line.key, event.target.value)}
              />
              <TextField {...field('name')} label="Name" wide />
              <TextField {...field('quantity')} label="Quantity" inputMode="decimal" />
              <SelectField {...field('unitCode')} label="Unit" options={UNITS} />
              <TextField {...field('unitPrice')} label="Price without tax" inputMode="decimal" />
              <TextField {...field('discountAmount')} label="Discount" inputMode="decimal" />
              <SelectField
                {...field('kind')}
                label="Kind"
                options={[
                  { code: 'service', label: 'Service' },
                  { code: 'goods', label: 'Goods' },
                ]}
              />
              {country === 'AE' && line.kind === 'goods' && (
                <TextField {...field('classificationCode')} label="HS code" />
              )}
              {country === 'AE' && <TextField {...field('description')} label="Description" wide />}
              <SelectField
                {...field('taxCategory')}
                label="Tax type"
                options={TAX_TYPES}
                onChange={(event) =>
                  changeLine(line.key, { taxCategory: event.target.value as TaxCategory, taxReasonCode: '' })
                }
              />
              {reasons.length > 0 && (
                <SelectField
                  {...field('taxReasonCode')}
                  label="Why no tax?"
                  empty="Choose one"
                  options={reasons.map((reason) => ({ code: reason.code, label: reason.text }))}
                  wide
                />
              )}
              <button
                type="button"
                className="remove"
                onClick={() => change({ lines: draft.lines.filter((one) => one.key !== line.key) })}
                aria-label={`Remove line ${index + 1}`}
              >
                Remove
              </button>
            </div>
          );
        })}
        <button type="button" onClick={() => change({ lines: [...draft.lines, emptyLine()] })}>
          Add a line
        </button>
      </fieldset>
      <div className="grid">
        <TextField
          {...text('orderReference')}
          label="Their purchase order"
          hint="If the customer gave you a number"
        />
        <TextField {...text('note')} label="Note on the invoice" wide />
      </div>
      <div className="form-end">
        <dl className="totals">
          <dt>Without tax</dt>
          <dd>{showMoney(totals.taxableTotal, draft.currency)}</dd>
          <dt>Tax</dt>
          <dd>{showMoney(totals.taxTotal, draft.currency)}</dd>
          <dt className="grand">Total</dt>
          <dd className="grand">{showMoney(totals.grandTotal, draft.currency)}</dd>
        </dl>
        <div className="actions">
          <Link className="button" to={id ? `/invoices/${id}` : '/invoices'}>
            Cancel
          </Link>
          <button className="primary" disabled={save.isPending}>
            {saved?.invoice.status === 'rejected' ? 'Save changes' : 'Save draft'}
          </button>
        </div>
      </div>
      <p className="hint">You can save a draft half finished. It is checked before you send it.</p>
    </form>
  );
}
