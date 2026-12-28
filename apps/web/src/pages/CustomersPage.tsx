import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, type ApiError } from '../api';
import { EditDialog } from '../parts/EditDialog';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { PartyFields } from '../parts/party-fields';
import { useCanEdit, useSession } from '../session';
import type { Customer } from '../types';

export function CustomersPage() {
  const canEdit = useCanEdit();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Partial<Customer> | null>(null);
  const { data } = useQuery({
    queryKey: ['customers', search],
    queryFn: () => api.get<Customer[]>(`/customers?search=${encodeURIComponent(search)}`),
    placeholderData: (previous) => previous,
  });
  return (
    <>
      <div className="title-row">
        <h1>Customers</h1>
        {canEdit && (
          <button className="primary" onClick={() => setOpen({})}>
            Add customer
          </button>
        )}
      </div>
      <div className="filters">
        <input
          type="search"
          aria-label="Search customers"
          placeholder="Name, tax number or email"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {data?.length === 0 ? (
        <p className="empty-list">
          {search
            ? 'No customer fits this search.'
            : 'No customers yet. Add one to start an invoice for a business.'}
        </p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th>Tax number</th>
                <th>City</th>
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
                  <td>{row.type === 'business' ? 'Business' : 'Person'}</td>
                  <td>
                    {row.taxNumber ??
                      (row.warnings.length > 0 ? <span className="status wait">Missing</span> : 'None')}
                  </td>
                  <td>{row.city}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <CustomerDialog customer={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function CustomerDialog({ customer, onClose }: { customer: Partial<Customer>; onClose: () => void }) {
  const session = useSession();
  const queries = useQueryClient();
  const [country, setCountry] = useState(customer.country ?? session.country);
  const [warning, setWarning] = useState<string | null>(null);
  const done = () => queries.invalidateQueries({ queryKey: ['customers'] });
  const save = useMutation<Customer, ApiError, Record<string, string>>({
    mutationFn: (values) =>
      customer.id ? api.put(`/customers/${customer.id}`, values) : api.post('/customers', values),
    onSuccess: async (saved) => {
      await done();
      if (saved.warnings.length > 0) setWarning(saved.warnings.map((one) => one.message).join(' '));
      else onClose();
    },
  });
  const archive = useMutation<unknown, ApiError>({
    mutationFn: () => api.delete(`/customers/${customer.id}`),
    onSuccess: async () => {
      await done();
      onClose();
    },
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(readForm(event.currentTarget));
  };
  if (warning)
    return (
      <EditDialog title="Saved, with a warning" onClose={onClose}>
        <p className="notice wait">{warning}</p>
        <div className="actions">
          <button className="primary" onClick={onClose}>
            Close
          </button>
        </div>
      </EditDialog>
    );
  return (
    <EditDialog title={customer.id ? 'Edit customer' : 'Add customer'} onClose={onClose}>
      <form onSubmit={submit}>
        <FormError error={save.error ?? archive.error} />
        <div className="grid">
          <SelectField
            name="type"
            label="Type"
            defaultValue={customer.type ?? 'business'}
            options={[
              { code: 'business', label: 'Business' },
              { code: 'consumer', label: 'Person' },
            ]}
          />
          <TextField
            name="legalName"
            label="Name"
            required
            defaultValue={customer.legalName}
            error={save.error}
          />
          <TextField
            name="country"
            label="Country code"
            required
            maxLength={2}
            value={country}
            onChange={(event) => setCountry(event.target.value.toUpperCase())}
            error={save.error}
            hint="SA, AE or another two-letter code"
          />
          <TextField
            name="taxNumber"
            label="Tax number"
            defaultValue={customer.taxNumber ?? ''}
            error={save.error}
          />
          <TextField
            name="email"
            label="Email"
            type="email"
            defaultValue={customer.email ?? ''}
            error={save.error}
          />
          <PartyFields key={country} country={country} values={customer} error={save.error} />
        </div>
        <div className="actions">
          {customer.id && (
            <button type="button" className="apart" onClick={() => archive.mutate()}>
              Archive
            </button>
          )}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={save.isPending}>
            Save customer
          </button>
        </div>
      </form>
    </EditDialog>
  );
}
