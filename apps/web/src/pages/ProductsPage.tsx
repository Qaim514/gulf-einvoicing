import { UNITS } from '@gulf/contracts';
import { TAX_REASONS, type TaxCategory } from '@gulf/core/browser';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, type ApiError } from '../api';
import { showNumber, showPrice } from '../format';
import { EditDialog } from '../parts/EditDialog';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { useCanEdit, useSession } from '../session';
import type { Product } from '../types';

const TAX_TYPES = [
  { code: 'S', label: 'Standard' },
  { code: 'Z', label: 'Zero-rated' },
  { code: 'E', label: 'Exempt' },
  { code: 'O', label: 'Out of scope' },
];

export function ProductsPage() {
  const canEdit = useCanEdit();
  const [open, setOpen] = useState<Partial<Product> | null>(null);
  const { data } = useQuery({ queryKey: ['products', ''], queryFn: () => api.get<Product[]>('/products') });
  const group = (kind: Product['kind'], title: string) => {
    const rows = data?.filter((row) => row.kind === kind) ?? [];
    return (
      <section>
        <h2>{title}</h2>
        {rows.length === 0 ? (
          <p className="empty-list">None yet.</p>
        ) : (
          <div className="table-frame">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Unit</th>
                  <th>Tax type</th>
                  <th className="number">Price without tax</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {canEdit ? (
                        <button className="link" onClick={() => setOpen(row)}>
                          <bdi>{row.name}</bdi>
                        </button>
                      ) : (
                        <bdi>{row.name}</bdi>
                      )}
                      <div className="second">{row.description}</div>
                    </td>
                    <td>{UNITS.find((unit) => unit.code === row.unitCode)?.label ?? row.unitCode}</td>
                    <td>{TAX_TYPES.find((type) => type.code === row.taxCategory)?.label}</td>
                    <td className="number">{showPrice(row.unitPrice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  };
  return (
    <>
      <div className="title-row">
        <h1>Products and services</h1>
        {canEdit && (
          <button className="primary" onClick={() => setOpen({})}>
            Add product
          </button>
        )}
      </div>
      {group('goods', 'Goods')}
      {group('service', 'Services')}
      {open && <ProductDialog product={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ProductDialog({ product, onClose }: { product: Partial<Product>; onClose: () => void }) {
  const { country } = useSession();
  const queries = useQueryClient();
  const [taxCategory, setTaxCategory] = useState<TaxCategory>(product.taxCategory ?? 'S');
  const [kind, setKind] = useState(product.kind ?? 'service');
  const onSuccess = async () => {
    await queries.invalidateQueries({ queryKey: ['products'] });
    onClose();
  };
  const save = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: (values) =>
      product.id ? api.put(`/products/${product.id}`, values) : api.post('/products', values),
    onSuccess,
  });
  const archive = useMutation<unknown, ApiError>({
    mutationFn: () => api.delete(`/products/${product.id}`),
    onSuccess,
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(readForm(event.currentTarget));
  };
  const reasons = TAX_REASONS[country].filter((reason) => reason.category === taxCategory);
  return (
    <EditDialog title={product.id ? 'Edit product' : 'Add product'} onClose={onClose}>
      <form onSubmit={submit}>
        <FormError error={save.error ?? archive.error} />
        <div className="grid">
          <SelectField
            name="kind"
            label="Kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as Product['kind'])}
            options={[
              { code: 'service', label: 'Service' },
              { code: 'goods', label: 'Goods' },
            ]}
          />
          <TextField name="name" label="Name" required defaultValue={product.name} error={save.error} />
          <TextField name="description" label="Description" defaultValue={product.description ?? ''} wide />
          <SelectField
            name="unitCode"
            label="Unit"
            options={UNITS}
            defaultValue={product.unitCode ?? 'H87'}
          />
          <TextField
            name="unitPrice"
            label="Price without tax"
            inputMode="decimal"
            required
            defaultValue={product.unitPrice && showNumber(product.unitPrice)}
            error={save.error}
          />
          <SelectField
            name="taxCategory"
            label="Tax type"
            options={TAX_TYPES}
            value={taxCategory}
            onChange={(event) => setTaxCategory(event.target.value as TaxCategory)}
          />
          {reasons.length > 0 && (
            <SelectField
              name="taxReasonCode"
              label="Why no tax?"
              empty="Choose one"
              defaultValue={product.taxReasonCode ?? ''}
              options={reasons.map((reason) => ({ code: reason.code, label: reason.text }))}
              wide
            />
          )}
          {country === 'AE' && kind === 'goods' && (
            <TextField
              name="classificationCode"
              label="HS code"
              defaultValue={product.classificationCode ?? ''}
            />
          )}
        </div>
        <div className="actions">
          {product.id && (
            <button type="button" className="apart" onClick={() => archive.mutate()}>
              Archive
            </button>
          )}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={save.isPending}>
            Save product
          </button>
        </div>
      </form>
    </EditDialog>
  );
}
