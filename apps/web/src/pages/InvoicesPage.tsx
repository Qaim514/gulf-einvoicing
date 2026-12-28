import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, type ApiError } from '../api';
import { showDate, showMoney } from '../format';
import { useBranches } from '../parts/Branches';
import { FormError } from '../parts/fields';
import { StatusMark } from '../parts/status';
import { useCanEdit } from '../session';
import type { InvoiceRow } from '../types';

interface Answer {
  total: number;
  page: number;
  pageSize: number;
  items: InvoiceRow[];
}

interface Sent {
  id: string;
  number: string | null;
  message: string | null;
}

export function InvoicesPage() {
  const canEdit = useCanEdit();
  const branches = useBranches().data ?? [];
  const queries = useQueryClient();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useSearchParams();
  const query = search.toString();
  const { data } = useQuery({
    queryKey: ['invoices', query],
    queryFn: () => api.get<Answer>(`/invoices?${query}`),
    placeholderData: keepPreviousData,
    refetchInterval: 5_000,
  });
  const drafts = data?.items.filter((row) => row.status === 'draft').map((row) => row.id) ?? [];
  const send = useMutation<Sent[], ApiError>({
    // The same drafts always make the same key, so pressing twice sends once.
    mutationFn: () => {
      const ids = [...chosen].sort();
      return api.post('/invoices/issue-many', { ids }, { 'idempotency-key': ids.join('').slice(0, 150) });
    },
    onSuccess: () => {
      setChosen(new Set());
      return queries.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
  const choose = (ids: string[], isChosen: boolean) =>
    setChosen((now) => {
      const next = new Set(now);
      for (const id of ids)
        if (isChosen) next.add(id);
        else next.delete(id);
      return next;
    });
  const change = (name: string, value: string) => {
    const next = new URLSearchParams(search);
    if (value) next.set(name, value);
    else next.delete(name);
    if (name !== 'page') next.delete('page');
    setSearch(next, { replace: true });
  };
  const page = data?.page ?? 1;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <div className="title-row">
        <h1>Invoices</h1>
        {canEdit && (
          <div className="actions">
            <Link className="button" to="/invoices/import">
              Import a CSV file
            </Link>
            <Link className="button primary" to="/invoices/new">
              New invoice
            </Link>
          </div>
        )}
      </div>
      <div className="filters">
        <input
          type="search"
          aria-label="Search by number or customer"
          placeholder="Number or customer"
          defaultValue={search.get('search') ?? ''}
          onChange={(event) => change('search', event.target.value)}
        />
        <select
          aria-label="Status"
          value={search.get('status') ?? ''}
          onChange={(event) => change('status', event.target.value)}
        >
          <option value="">Every status</option>
          <option value="draft">Drafts</option>
          <option value="issued">On their way</option>
          <option value="accepted">Accepted</option>
          <option value="rejected">Rejected</option>
        </select>
        <select
          aria-label="Type"
          value={search.get('type') ?? ''}
          onChange={(event) => change('type', event.target.value)}
        >
          <option value="">Invoices and credit notes</option>
          <option value="invoice">Invoices</option>
          <option value="credit_note">Credit notes</option>
        </select>
        {branches.length > 1 && (
          <select
            aria-label="Branch"
            value={search.get('branchId') ?? ''}
            onChange={(event) => change('branchId', event.target.value)}
          >
            <option value="">Every branch</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        )}
        <label>
          Issued from{' '}
          <input
            type="date"
            value={search.get('from') ?? ''}
            onChange={(event) => change('from', event.target.value)}
          />
        </label>
        <label>
          to{' '}
          <input
            type="date"
            value={search.get('to') ?? ''}
            onChange={(event) => change('to', event.target.value)}
          />
        </label>
      </div>
      <FormError error={send.error} />
      {send.data && <SentResult sent={send.data} />}
      {chosen.size > 0 && (
        <p className="notice plain">
          <span>
            {chosen.size} {chosen.size === 1 ? 'draft' : 'drafts'} chosen
          </span>
          <button className="primary" onClick={() => send.mutate()} disabled={send.isPending}>
            {send.isPending ? 'Sending' : 'Send them'}
          </button>
          <button onClick={() => setChosen(new Set())}>Clear</button>
        </p>
      )}
      {data && data.items.length === 0 ? (
        <p className="empty-list">
          {query ? 'No invoice fits this search. Change or clear a filter.' : 'No invoices yet.'}
        </p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                {canEdit && (
                  <th className="tick-box">
                    {drafts.length > 0 && (
                      <input
                        type="checkbox"
                        aria-label="Choose every draft on this page"
                        checked={drafts.every((id) => chosen.has(id))}
                        onChange={(event) => choose(drafts, event.target.checked)}
                      />
                    )}
                  </th>
                )}
                <th>Number</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Issued</th>
                <th className="number">Total</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((row) => (
                <tr key={row.id}>
                  {canEdit && (
                    <td className="tick-box">
                      {row.status === 'draft' && (
                        <input
                          type="checkbox"
                          aria-label={`Choose the draft for ${row.customerName ?? 'a consumer'}`}
                          checked={chosen.has(row.id)}
                          onChange={(event) => choose([row.id], event.target.checked)}
                        />
                      )}
                    </td>
                  )}
                  <td>
                    <Link to={`/invoices/${row.id}`}>{row.number ?? 'Draft'}</Link>
                    {row.type === 'credit_note' && <div className="second">Credit note</div>}
                    {branches.length > 1 && <div className="second">{row.branchName}</div>}
                  </td>
                  <td>
                    <bdi>
                      {row.customerName ?? (row.buyerType === 'consumer' ? 'Consumer' : 'No customer yet')}
                    </bdi>
                  </td>
                  <td>
                    <StatusMark status={row.status} sending={row.sending} />
                  </td>
                  <td className="nowrap">{showDate(row.issueDate)}</td>
                  <td className="number">
                    {row.type === 'credit_note' && '−'}
                    {showMoney(row.grandTotal, row.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="pager">
          <button disabled={page <= 1} onClick={() => change('page', String(page - 1))}>
            Newer
          </button>
          <span>
            Page {page} of {pages}, {data!.total.toLocaleString('en')} in all
          </span>
          <button disabled={page >= pages} onClick={() => change('page', String(page + 1))}>
            Older
          </button>
        </div>
      )}
    </>
  );
}

function SentResult({ sent }: { sent: Sent[] }) {
  const bad = sent.filter((one) => !one.number);
  return (
    <div className={`notice ${bad.length > 0 ? 'bad' : 'good'}`} role="status">
      <span>
        {sent.length - bad.length} of {sent.length} are on their way.
      </span>
      {bad.length > 0 && (
        <ul>
          {bad.map((one) => (
            <li key={one.id}>
              <Link to={`/invoices/${one.id}`}>This draft</Link> stayed here. {one.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
