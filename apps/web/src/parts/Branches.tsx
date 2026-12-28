import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type ApiError } from '../api';
import { useSession } from '../session';
import type { Branch } from '../types';
import { EditDialog } from './EditDialog';
import { FormError, readForm, TextField } from './fields';
import { AddressFields } from './party-fields';

export const useBranches = () =>
  useQuery({ queryKey: ['branches'], queryFn: () => api.get<Branch[]>('/branches') });

export function Branches() {
  const { role, country } = useSession();
  const { data } = useBranches();
  const [open, setOpen] = useState<Branch | 'new' | null>(null);
  return (
    <section>
      <div className="title-row">
        <h2>Branches</h2>
        {role === 'owner' && <button onClick={() => setOpen('new')}>Add a branch</button>}
      </div>
      <p>
        Each branch has its own invoice numbers
        {country === 'SA' && ', its own certificate and its own chain of files'}.
      </p>
      <div className="table-frame">
        <table>
          <thead>
            <tr>
              <th>Branch</th>
              <th>Invoice numbers</th>
              <th>Address on invoices</th>
              {role === 'owner' && <th></th>}
            </tr>
          </thead>
          <tbody>
            {data?.map((branch) => (
              <tr key={branch.id}>
                <td>
                  <bdi>{branch.name}</bdi>
                </td>
                <td className="nowrap">{branch.isMain ? '' : `${branch.code}-`}INV-000001</td>
                <td>
                  {branch.street ? (
                    <bdi>
                      {[branch.buildingNumber, branch.street, branch.district, branch.city]
                        .filter(Boolean)
                        .join(', ')}
                    </bdi>
                  ) : (
                    <span className="second">The company address</span>
                  )}
                </td>
                {role === 'owner' && (
                  <td>{!branch.isMain && <button onClick={() => setOpen(branch)}>Change</button>}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <BranchDialog branch={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function BranchDialog({ branch, onClose }: { branch: Branch | null; onClose: () => void }) {
  const { country } = useSession();
  const queries = useQueryClient();
  const save = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: (values) =>
      branch ? api.put(`/branches/${branch.id}`, values) : api.post('/branches', values),
    onSuccess: async () => {
      await Promise.all(['branches', 'units'].map((key) => queries.invalidateQueries({ queryKey: [key] })));
      onClose();
    },
  });
  return (
    <EditDialog title={branch ? `Change ${branch.name}` : 'Add a branch'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(readForm(event.currentTarget));
        }}
      >
        <FormError error={save.error} />
        <div className="grid">
          <TextField
            name="name"
            label="Name"
            required
            maxLength={60}
            defaultValue={branch?.name}
            error={save.error}
          />
          {!branch && (
            <TextField
              name="code"
              label="Code for invoice numbers"
              required
              maxLength={6}
              hint="2 to 6 letters, for example JED. It can never change."
              error={save.error}
            />
          )}
          <TextField
            name="registrationNumber"
            label="Registration number"
            defaultValue={branch?.registrationNumber ?? ''}
            hint={country === 'SA' ? "The branch's own commercial registration" : 'If it has its own licence'}
            error={save.error}
          />
        </div>
        <h3>Address</h3>
        <p className="second">Leave it empty to use the company address.</p>
        <div className="grid">
          <AddressFields country={country} values={branch ?? undefined} error={save.error} />
        </div>
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={save.isPending}>
            {branch ? 'Save branch' : 'Add branch'}
          </button>
        </div>
      </form>
    </EditDialog>
  );
}
