import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api';
import { showDate, showMoney } from '../format';
import { StatusMark } from '../parts/status';
import { useCanEdit } from '../session';
import type { InvoiceRow } from '../types';

interface Answer {
  total: number;
  page: number;
  pageSize: number;
  items: InvoiceRow[];
}

export function InvoicesPage() {
  const canEdit = useCanEdit();
  const [search, setSearch] = useSearchParams();
  const query = search.toString();
  const { data } = useQuery({
    queryKey: ['invoices', query],
    queryFn: () => api.get<Answer>(`/invoices?${query}`),
    placeholderData: keepPreviousData,
    refetchInterval: 5_000,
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
      {data && data.items.length === 0 ? (
        <p className="empty-list">
          {query ? 'No invoice fits this search. Change or clear a filter.' : 'No invoices yet.'}
        </p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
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
                  <td>
                    <Link to={`/invoices/${row.id}`}>{row.number ?? 'Draft'}</Link>
                    {row.type === 'credit_note' && <div className="second">Credit note</div>}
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
