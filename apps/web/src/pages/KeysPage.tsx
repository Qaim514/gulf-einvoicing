import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, type ApiError } from '../api';
import { showTime } from '../format';
import { useBranches } from '../parts/Branches';
import { EditDialog } from '../parts/EditDialog';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { ShowOnce } from '../parts/ShowOnce';
import { ConnectNav } from '../parts/Tabs';
import { useSession } from '../session';

interface ApiKey {
  id: string;
  name: string;
  start: string;
  role: 'accountant' | 'viewer';
  branchId: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  person: string;
}
const ROLES = [
  { code: 'accountant', label: 'Make and send invoices' },
  { code: 'viewer', label: 'Only read' },
];

export function KeysPage() {
  const queries = useQueryClient();
  const branches = useBranches().data ?? [];
  const [isAdding, setIsAdding] = useState(false);
  const { data } = useQuery({ queryKey: ['api-keys'], queryFn: () => api.get<ApiKey[]>('/api-keys') });
  const revoke = useMutation<unknown, ApiError, string>({
    mutationFn: (id) => api.delete(`/api-keys/${id}`),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['api-keys'] }),
  });
  return (
    <>
      <ConnectNav />
      <div className="title-row">
        <h1>API keys</h1>
        <button className="primary" onClick={() => setIsAdding(true)}>
          Make a key
        </button>
      </div>
      <p>
        With a key, your own program makes and sends invoices. A key cannot approve supplier invoices, add
        people or make other keys. It stops working when the person who made it loses access.
      </p>
      <FormError error={revoke.error} />
      {data?.length === 0 ? (
        <p className="empty-list">No keys yet.</p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Starts with</th>
                <th>Can</th>
                {branches.length > 1 && <th>Branch</th>}
                <th>Last used</th>
                <th>Access</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((key) => (
                <tr key={key.id}>
                  <td>
                    <bdi>{key.name}</bdi>
                    <div className="second">Made by {key.person}</div>
                  </td>
                  <td>{key.start}</td>
                  <td>{ROLES.find((role) => role.code === key.role)!.label}</td>
                  {branches.length > 1 && (
                    <td>{branches.find((branch) => branch.id === key.branchId)?.name ?? 'Every branch'}</td>
                  )}
                  <td className="nowrap">{key.lastUsedAt ? showTime(key.lastUsedAt) : 'Never'}</td>
                  <td>
                    <button onClick={() => revoke.mutate(key.id)}>Stop this key</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <TestCompany />
      {isAdding && <KeyDialog onClose={() => setIsAdding(false)} />}
    </>
  );
}

function KeyDialog({ onClose }: { onClose: () => void }) {
  const queries = useQueryClient();
  const branches = useBranches().data ?? [];
  const create = useMutation<{ key: string }, ApiError, Record<string, string>>({
    mutationFn: (values) => api.post('/api-keys', values),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['api-keys'] }),
  });
  if (create.data)
    return (
      <EditDialog title="Copy your key now" onClose={onClose}>
        <p>You cannot see it again. Keep it on your server, not in a web page and not on GitHub.</p>
        <ShowOnce label="API key" value={create.data.key} onClose={onClose} />
      </EditDialog>
    );
  return (
    <EditDialog title="Make a key" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(readForm(event.currentTarget));
        }}
      >
        <FormError error={create.error} />
        <TextField
          name="name"
          label="Name"
          required
          maxLength={60}
          error={create.error}
          hint="The program that uses it, for example Web shop"
        />
        <SelectField name="role" label="This key can" options={ROLES} />
        {branches.length > 1 && (
          <SelectField
            name="branchId"
            label="Branch"
            empty="Every branch"
            options={branches.map((branch) => ({ code: branch.id, label: branch.name }))}
          />
        )}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={create.isPending}>
            Make the key
          </button>
        </div>
      </form>
    </EditDialog>
  );
}

function TestCompany() {
  const { isTest } = useSession();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const open = useMutation<unknown, ApiError>({
    mutationFn: () => api.post('/test-company'),
    onSuccess: async () => {
      navigate('/connect/keys');
      await queries.resetQueries();
    },
  });
  return (
    <section>
      <h2>Test mode</h2>
      {isTest ? (
        <p>
          You are in the test company. Its keys start with gk_test_. Nothing here changes your own company,
          and it can never connect to ZATCA. Go back with the company list at the top.
        </p>
      ) : (
        <>
          <p>
            The test company is a second company with an invented tax number. Build your program against it
            first. Its invoices, customers and keys stay apart from yours.
          </p>
          <FormError error={open.error} />
          <button onClick={() => open.mutate()} disabled={open.isPending}>
            Open the test company
          </button>
        </>
      )}
    </section>
  );
}
