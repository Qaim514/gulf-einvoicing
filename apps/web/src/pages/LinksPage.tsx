import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { PAYMENT_MEANS } from '@gulf/contracts';
import { api, type ApiError } from '../api';
import { showDate, showTime, today } from '../format';
import { useBranches } from '../parts/Branches';
import { EditDialog } from '../parts/EditDialog';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { ConnectNav } from '../parts/Tabs';

type System = 'odoo' | 'shopify';
interface SystemLink {
  id: string;
  system: System;
  address: string;
  databaseName: string;
  branchName: string;
  importFrom: string;
  lastRunAt: string | null;
  lastProblem: string | null;
  imported: number;
}
interface Item {
  id: string;
  number: string;
  state: 'imported' | 'check' | 'skipped';
  message: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  updatedAt: string;
}
interface RunAnswer {
  created: number;
  toCheck: object[];
  hasMore: boolean;
}
const NAMES: Record<System, string> = { odoo: 'Odoo', shopify: 'Shopify' };

const invoices = (count: number) => (count === 1 ? '1 invoice' : `${count} invoices`);
function describe({ created, toCheck, hasMore }: RunAnswer): string {
  return [
    created === 0 ? 'No new drafts.' : `Made ${invoices(created)} as drafts.`,
    toCheck.length > 0 && `Look at ${invoices(toCheck.length)}. The list says why.`,
    hasMore && 'There are more. Import again to get the next part.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function LinksPage() {
  const queries = useQueryClient();
  const [isAdding, setIsAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ['links'], queryFn: () => api.get<SystemLink[]>('/links') });
  const refresh = () =>
    Promise.all(
      ['links', 'link-items', 'invoices', 'customers'].map((key) =>
        queries.invalidateQueries({ queryKey: [key] }),
      ),
    );
  const run = useMutation<RunAnswer, ApiError, string>({
    mutationFn: (id) => api.post(`/links/${id}/run`),
    onMutate: setOpen,
    onSettled: refresh,
  });
  const remove = useMutation<unknown, ApiError, string>({
    mutationFn: (id) => api.delete(`/links/${id}`),
    onSuccess: refresh,
  });
  return (
    <>
      <ConnectNav />
      <div className="title-row">
        <h1>Other systems</h1>
        <button className="primary" onClick={() => setIsAdding(true)}>
          Connect a system
        </button>
      </div>
      <p>
        Bring in invoices from Odoo and orders from Shopify. They come in as drafts, and nothing is sent until
        you send it. Each one comes in once. For another accounting program, save a CSV file there and use{' '}
        <Link to="/invoices/import">Import invoices</Link>.
      </p>
      <FormError error={run.error ?? remove.error} />
      {run.data && (
        <p className={run.data.toCheck.length > 0 ? 'notice wait' : 'notice good'} role="status">
          {describe(run.data)}
        </p>
      )}
      {data?.length === 0 ? (
        <p className="empty-list">No systems yet.</p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>System</th>
                <th>Imports from</th>
                <th>Last import</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((link) => (
                <Fragment key={link.id}>
                  <tr>
                    <td>
                      {NAMES[link.system]}
                      <div className="second code">{link.address}</div>
                      {link.databaseName && <div className="second">Database {link.databaseName}</div>}
                    </td>
                    <td>
                      <span className="nowrap">{showDate(link.importFrom)}</span>
                      <div className="second">To {link.branchName}</div>
                    </td>
                    <td className="long">
                      {link.lastRunAt ? showTime(link.lastRunAt) : 'Never'}
                      {link.lastProblem ? (
                        <div className="second">{link.lastProblem}</div>
                      ) : (
                        <div className="second">{invoices(link.imported)} in total</div>
                      )}
                    </td>
                    <td>
                      <div className="actions">
                        <button onClick={() => run.mutate(link.id)} disabled={run.isPending}>
                          {run.isPending && run.variables === link.id ? 'Importing…' : 'Import now'}
                        </button>
                        <button
                          aria-expanded={open === link.id}
                          onClick={() => setOpen(open === link.id ? null : link.id)}
                        >
                          {open === link.id ? 'Hide list' : 'Show list'}
                        </button>
                        <button onClick={() => remove.mutate(link.id)} disabled={run.isPending}>
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                  {open === link.id && (
                    <tr>
                      <td colSpan={4}>
                        <Items id={link.id} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isAdding && <LinkDialog onClose={() => setIsAdding(false)} />}
    </>
  );
}

function Items({ id }: { id: string }) {
  const { data } = useQuery({
    queryKey: ['link-items', id],
    queryFn: () => api.get<Item[]>(`/links/${id}/items`),
  });
  if (!data) return null;
  if (data.length === 0) return <p className="empty-list">Nothing here yet. Import to fill this list.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>Number there</th>
          <th>State</th>
          <th>Invoice here</th>
          <th>Read</th>
        </tr>
      </thead>
      <tbody>
        {data.map((item) => (
          <tr key={item.id}>
            <td>
              <bdi>{item.number}</bdi>
            </td>
            <td className="long">
              {item.state === 'imported' && <span className="status good">Imported</span>}
              {item.state === 'check' && <span className="status wait">Look at it</span>}
              {item.state === 'skipped' && <span className="status plain">Left out</span>}
              {item.message && <div className="second">{item.message}</div>}
            </td>
            <td>
              {item.invoiceId ? (
                <Link to={`/invoices/${item.invoiceId}`}>{item.invoiceNumber ?? 'Draft'}</Link>
              ) : (
                item.state !== 'skipped' && 'Deleted'
              )}
            </td>
            <td className="nowrap">{showTime(item.updatedAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LinkDialog({ onClose }: { onClose: () => void }) {
  const queries = useQueryClient();
  const branches = useBranches().data ?? [];
  const [system, setSystem] = useState<System>('odoo');
  const add = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: (values) => api.post('/links', values),
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: ['links'] });
      onClose();
    },
  });
  const { error } = add;
  return (
    <EditDialog title="Connect a system" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate(readForm(event.currentTarget));
        }}
      >
        <FormError error={error} />
        <SelectField
          name="system"
          label="System"
          options={Object.entries(NAMES).map(([code, label]) => ({ code, label }))}
          value={system}
          onChange={(event) => setSystem(event.target.value as System)}
        />
        {system === 'odoo' ? (
          <Fragment key="odoo">
            <TextField
              name="address"
              label="Address"
              required
              error={error}
              hint="For example https://company.odoo.com. It needs Odoo 19 or newer."
            />
            <TextField
              name="databaseName"
              label="Database"
              error={error}
              hint="Only when your Odoo has more than one"
            />
            <TextField
              name="apiKey"
              label="API key"
              type="password"
              autoComplete="off"
              required
              error={error}
              hint="Make one in Odoo, under your profile and Account security"
            />
          </Fragment>
        ) : (
          <Fragment key="shopify">
            <TextField
              name="address"
              label="Shop address"
              required
              error={error}
              hint="It ends with .myshopify.com"
            />
            <TextField name="clientId" label="Client ID" autoComplete="off" required error={error} />
            <TextField
              name="clientSecret"
              label="Client secret"
              type="password"
              autoComplete="off"
              required
              error={error}
              hint="Both are in the settings of your app at Shopify. The app needs the read_orders permission."
            />
          </Fragment>
        )}
        <TextField
          name="importFrom"
          label="First day to import"
          type="date"
          defaultValue={today()}
          required
          error={error}
          hint="Older invoices stay out. Choose a day after your last invoice that was sent some other way."
        />
        <SelectField
          name="paymentMeansCode"
          label="How these are paid"
          options={PAYMENT_MEANS}
          defaultValue="30"
          hint="You can change it on each draft."
        />
        {branches.length > 1 && (
          <SelectField
            name="branchId"
            label="Branch"
            options={branches.map((branch) => ({ code: branch.id, label: branch.name }))}
          />
        )}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={add.isPending}>
            {add.isPending ? 'Trying it…' : 'Connect'}
          </button>
        </div>
      </form>
    </EditDialog>
  );
}
