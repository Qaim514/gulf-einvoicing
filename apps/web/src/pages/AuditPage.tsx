import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { showTime } from '../format';
import { ChecksNav } from '../parts/Tabs';

interface Entry {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
  person: string | null;
  /** The name of the API key, when a program did it. */
  apiKey: string | null;
}
const HIDDEN = new Set([
  'id',
  'companyId',
  'createdAt',
  'updatedAt',
  'sellerSnapshot',
  'buyerSnapshot',
  'lines',
  'createdBy',
]);

/** Only the values that are different. */
function changes(entry: Entry): string[] {
  const names = new Set([...Object.keys(entry.before ?? {}), ...Object.keys(entry.after ?? {})]);
  const show = (value: unknown) =>
    value === null || value === undefined || value === '' ? 'empty' : String(value);
  return [...names]
    .filter(
      (name) =>
        !HIDDEN.has(name) &&
        JSON.stringify(entry.before?.[name] ?? null) !== JSON.stringify(entry.after?.[name] ?? null),
    )
    .map((name) =>
      entry.before
        ? `${name}: ${show(entry.before[name])} to ${show(entry.after?.[name])}`
        : `${name}: ${show(entry.after?.[name])}`,
    );
}

export function AuditPage() {
  const [page, setPage] = useState(1);
  const { data } = useQuery({
    queryKey: ['audit', page],
    queryFn: () => api.get<Entry[]>(`/audit?page=${page}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <ChecksNav />
      <h1>History</h1>
      <p>Every change, with its person and time. Nobody can edit or delete this list.</p>
      <div className="table-frame">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Person</th>
              <th>Action</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((entry) => (
              <tr key={entry.id}>
                <td className="nowrap">{showTime(entry.createdAt)}</td>
                <td>
                  {entry.person ?? 'The system'}
                  {entry.apiKey && <div className="second">With the key {entry.apiKey}</div>}
                </td>
                <td className="nowrap">
                  {entry.entityType === 'invoice' ? (
                    <Link to={`/invoices/${entry.entityId}`}>{entry.action}</Link>
                  ) : (
                    entry.action
                  )}
                </td>
                <td className="long second">{changes(entry).slice(0, 6).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          Newer
        </button>
        <span>Page {page}</span>
        <button disabled={(data?.length ?? 0) < 50} onClick={() => setPage(page + 1)}>
          Older
        </button>
      </div>
    </>
  );
}
