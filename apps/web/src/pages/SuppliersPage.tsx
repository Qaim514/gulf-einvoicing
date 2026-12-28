import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, type ApiError } from '../api';
import { EditDialog } from '../parts/EditDialog';
import { FormError, readForm, TextField } from '../parts/fields';
import { PurchasingNav } from '../parts/Tabs';
import { useCanEdit, useSession } from '../session';

export interface Supplier {
  id: string;
  legalName: string;
  taxNumber: string | null;
  bankAccount: string | null;
  email: string | null;
}
export const useSuppliers = () =>
  useQuery({ queryKey: ['suppliers'], queryFn: () => api.get<Supplier[]>('/suppliers') });

export function SuppliersPage() {
  const canEdit = useCanEdit();
  const { data } = useSuppliers();
  const [open, setOpen] = useState<Partial<Supplier> | null>(null);
  return (
    <>
      <PurchasingNav />
      <div className="title-row">
        <h1>Suppliers</h1>
        {canEdit && (
          <button className="primary" onClick={() => setOpen({})}>
            Add supplier
          </button>
        )}
      </div>
      {data?.length === 0 ? (
        <p className="empty-list">
          No suppliers yet. The first invoice of a supplier adds it here by itself.
        </p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Tax number</th>
                <th>Confirmed bank account</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((row) => (
                <tr key={row.id}>
                  <td>
                    {canEdit ? (
                      <button className="link" onClick={() => setOpen(row)}>
                        <bdi>{row.legalName}</bdi>
                      </button>
                    ) : (
                      <bdi>{row.legalName}</bdi>
                    )}
                  </td>
                  <td>{row.taxNumber ?? 'None'}</td>
                  <td>
                    {row.bankAccount ?? (
                      <span className="second">Saved when you approve the first invoice</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <SupplierDialog supplier={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SupplierDialog({ supplier, onClose }: { supplier: Partial<Supplier>; onClose: () => void }) {
  const { role } = useSession();
  const queries = useQueryClient();
  const done = async () => {
    await queries.invalidateQueries({ queryKey: ['suppliers'] });
    onClose();
  };
  const save = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: (values) =>
      supplier.id ? api.put(`/suppliers/${supplier.id}`, values) : api.post('/suppliers', values),
    onSuccess: done,
  });
  const archive = useMutation<unknown, ApiError>({
    mutationFn: () => api.delete(`/suppliers/${supplier.id}`),
    onSuccess: done,
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(readForm(event.currentTarget));
  };
  const text = (name: keyof Supplier, label: string, more = {}) => (
    <TextField name={name} label={label} defaultValue={supplier[name] ?? ''} error={save.error} {...more} />
  );
  return (
    <EditDialog title={supplier.id ? 'Edit supplier' : 'Add supplier'} onClose={onClose}>
      <form onSubmit={submit}>
        <FormError error={save.error ?? archive.error} />
        <div className="grid">
          {text('legalName', 'Name', { required: true })}
          {text('taxNumber', 'Tax number', { inputMode: 'numeric' })}
          {text('email', 'Email', { type: 'email' })}
          {text('bankAccount', 'Bank account (IBAN)', {
            readOnly: !!supplier.id && role !== 'owner',
            hint: 'Only an owner can change it.',
          })}
        </div>
        <div className="actions">
          {supplier.id && (
            <button type="button" className="apart" onClick={() => archive.mutate()}>
              Archive
            </button>
          )}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={save.isPending}>
            Save supplier
          </button>
        </div>
      </form>
    </EditDialog>
  );
}
