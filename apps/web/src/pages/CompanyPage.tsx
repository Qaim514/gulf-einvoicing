import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, type ApiError } from '../api';
import { showDate } from '../format';
import { EditDialog } from '../parts/EditDialog';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { PartyFields } from '../parts/party-fields';
import { useSession } from '../session';
import type { Company, Session } from '../types';

export function CompanyPage() {
  const session = useSession();
  return (
    <>
      <h1>Company</h1>
      <Profile />
      {session.country === 'SA' && <Units />}
      <People />
    </>
  );
}

function Profile() {
  const { role, country } = useSession();
  const queries = useQueryClient();
  const { data } = useQuery({ queryKey: ['company'], queryFn: () => api.get<Company>('/company') });
  const save = useMutation<Company, ApiError, Record<string, string>>({
    mutationFn: (values) => api.put('/company', values),
    onSuccess: (company) => queries.setQueryData(['company'], company),
  });
  if (!data) return null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(readForm(event.currentTarget));
  };
  return (
    <form onSubmit={submit}>
      <FormError error={save.error} />
      {save.isSuccess && (
        <p className="notice good" role="status">
          Company saved. New invoices use these details. Invoices that you already sent keep the old ones.
        </p>
      )}
      <fieldset disabled={role !== 'owner'}>
        <legend>Details on every invoice</legend>
        <div className="grid">
          <TextField
            name="legalName"
            label="Legal name"
            required
            defaultValue={data.legalName}
            error={save.error}
          />
          <TextField
            name="legalNameAr"
            label="Legal name in Arabic"
            dir="auto"
            defaultValue={data.legalNameAr ?? ''}
            error={save.error}
          />
          <TextField
            name="taxNumber"
            label="Tax number"
            required
            defaultValue={data.taxNumber ?? ''}
            error={save.error}
          />
          <TextField
            name="bankAccount"
            label="Bank account (IBAN)"
            defaultValue={data.bankAccount ?? ''}
            error={save.error}
          />
          <PartyFields country={country} values={data} error={save.error} isSeller />
        </div>
        {role === 'owner' && (
          <button className="primary" disabled={save.isPending}>
            Save company
          </button>
        )}
      </fieldset>
    </form>
  );
}

interface Unit {
  id: string;
  name: string;
  mode: 'test' | 'sandbox';
  lastCounter: string;
  certificateExpiresAt: string | null;
}
interface ChainReport {
  ok: boolean;
  checked: number;
  problems: { documentId: string; counter: number; message: string }[];
}

function Units() {
  const { role } = useSession();
  const [isConnecting, setIsConnecting] = useState(false);
  const { data } = useQuery({ queryKey: ['units'], queryFn: () => api.get<Unit[]>('/units') });
  return (
    <section>
      <div className="title-row">
        <h2>Saudi units</h2>
        {role === 'owner' && (
          <button onClick={() => setIsConnecting(true)}>Connect to ZATCA's sandbox</button>
        )}
      </div>
      <p>
        A unit signs invoices with its own certificate. Each file it signs points to the one before, so a
        changed file breaks the chain.
      </p>
      {data?.map((unit) => (
        <UnitRow key={unit.id} unit={unit} />
      ))}
      {isConnecting && <SandboxDialog onClose={() => setIsConnecting(false)} />}
    </section>
  );
}

function SandboxDialog({ onClose }: { onClose: () => void }) {
  const queries = useQueryClient();
  const connect = useMutation<Unit, ApiError, Record<string, string>>({
    mutationFn: (values) => api.post('/units/sandbox', values),
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: ['units'] });
      onClose();
    },
  });
  return (
    <EditDialog title="Connect to ZATCA's sandbox" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          connect.mutate(readForm(event.currentTarget));
        }}
      >
        <p>
          This makes a new unit with a test certificate from ZATCA. New invoices use it from then on. The
          sandbox takes only test data.
        </p>
        <FormError error={connect.error} />
        <TextField name="name" label="Name of the unit" required maxLength={64} error={connect.error} />
        <TextField
          name="otp"
          label="One-time password"
          inputMode="numeric"
          autoComplete="off"
          required
          error={connect.error}
          hint="6 digits, from ZATCA's developer portal"
        />
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={connect.isPending}>
            {connect.isPending ? 'Getting the certificate' : 'Connect'}
          </button>
        </div>
      </form>
    </EditDialog>
  );
}

function UnitRow({ unit }: { unit: Unit }) {
  const check = useMutation<ChainReport, ApiError>({ mutationFn: () => api.get(`/units/${unit.id}/chain`) });
  return (
    <div className="unit">
      <div>
        <strong>{unit.name}</strong>
        <div className="second">
          {unit.mode === 'test'
            ? 'Test certificate, sends to the fake provider'
            : 'ZATCA sandbox certificate'}
          {unit.certificateExpiresAt && `, valid until ${showDate(unit.certificateExpiresAt.slice(0, 10))}`}
        </div>
      </div>
      <div>{Number(unit.lastCounter).toLocaleString('en')} files signed</div>
      <button onClick={() => check.mutate()} disabled={check.isPending}>
        {check.isPending ? 'Checking' : 'Check the chain'}
      </button>
      <FormError error={check.error} />
      {check.data &&
        (check.data.ok ? (
          <p className="notice good" role="status">
            All {check.data.checked} files are unchanged and in order.
          </p>
        ) : (
          <div className="notice bad" role="alert">
            <ul>
              {check.data.problems.slice(0, 10).map((problem, index) => (
                <li key={index}>
                  Counter {problem.counter}: {problem.message}
                </li>
              ))}
            </ul>
          </div>
        ))}
    </div>
  );
}

interface User {
  id: string;
  email: string;
  fullName: string;
  role: Session['role'];
  disabledAt: string | null;
}
const ROLES = [
  { code: 'accountant', label: 'Accountant: makes and sends invoices' },
  { code: 'viewer', label: 'Viewer: only reads' },
  { code: 'owner', label: 'Owner: also changes the company' },
];

function People() {
  const session = useSession();
  const queries = useQueryClient();
  const [isAdding, setIsAdding] = useState(false);
  const { data } = useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/users') });
  const refresh = () => queries.invalidateQueries({ queryKey: ['users'] });
  const change = useMutation<
    unknown,
    ApiError,
    { id: string } & Partial<{ role: string; disabled: boolean }>
  >({
    mutationFn: ({ id, ...values }) => api.patch(`/users/${id}`, values),
    onSuccess: refresh,
  });
  const add = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: (values) => api.post('/users', values),
    onSuccess: async () => {
      await refresh();
      setIsAdding(false);
    },
  });
  const isOwner = session.role === 'owner';
  return (
    <section>
      <div className="title-row">
        <h2>People</h2>
        {isOwner && <button onClick={() => setIsAdding(true)}>Add a person</button>}
      </div>
      <FormError error={change.error} />
      <div className="table-frame">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              {isOwner && <th>Access</th>}
            </tr>
          </thead>
          <tbody>
            {data?.map((user) => {
              const isMe = user.id === session.userId;
              return (
                <tr key={user.id}>
                  <td>
                    {user.fullName}
                    <div className="second">{user.email}</div>
                  </td>
                  <td>
                    {isOwner && !isMe ? (
                      <select
                        aria-label={`Role of ${user.fullName}`}
                        value={user.role}
                        onChange={(event) => change.mutate({ id: user.id, role: event.target.value })}
                      >
                        <option value="owner">Owner</option>
                        <option value="accountant">Accountant</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    ) : (
                      <span className="capital">{user.role}</span>
                    )}
                  </td>
                  {isOwner && (
                    <td>
                      {isMe ? (
                        'You'
                      ) : (
                        <button onClick={() => change.mutate({ id: user.id, disabled: !user.disabledAt })}>
                          {user.disabledAt ? 'Give access back' : 'Remove access'}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {isAdding && (
        <EditDialog title="Add a person" onClose={() => setIsAdding(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              add.mutate(readForm(event.currentTarget));
            }}
          >
            <FormError error={add.error} />
            <TextField name="fullName" label="Name" required error={add.error} />
            <TextField name="email" label="Email" type="email" required error={add.error} />
            <TextField
              name="password"
              label="First password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              hint="At least 10 characters"
              error={add.error}
            />
            <SelectField name="role" label="Role" options={ROLES} />
            <div className="actions">
              <button type="button" onClick={() => setIsAdding(false)}>
                Cancel
              </button>
              <button className="primary" disabled={add.isPending}>
                Add person
              </button>
            </div>
          </form>
        </EditDialog>
      )}
    </section>
  );
}
