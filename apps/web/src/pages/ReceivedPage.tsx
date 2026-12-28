import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, type ApiError } from '../api';
import { showDate, showMoney } from '../format';
import { FormError } from '../parts/fields';
import { PurchasingNav } from '../parts/Tabs';
import { useCanEdit, useSession } from '../session';

export type Decision = 'waiting' | 'approved' | 'refused';
export const DECISIONS: Record<Decision, { label: string; tone: string }> = {
  waiting: { label: 'Waiting for you', tone: 'wait' },
  approved: { label: 'Approved', tone: 'good' },
  refused: { label: 'Refused', tone: 'bad' },
};
interface Row {
  id: string;
  number: string;
  type: 'invoice' | 'credit_note';
  status: Decision;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  grandTotal: string;
  supplierName: string;
  orderNumber: string | null;
  differences: number;
  warnings: number;
}

export function ReceivedPage() {
  const canEdit = useCanEdit();
  const { country } = useSession();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const { data } = useQuery({
    queryKey: ['received', search, status],
    queryFn: () => api.get<Row[]>(`/received?${new URLSearchParams({ search, ...(status && { status }) })}`),
    placeholderData: (previous) => previous,
    refetchInterval: 5_000,
  });
  const upload = useMutation<{ id: string }, ApiError, File>({
    mutationFn: async (file) => api.post('/received', await file.text()),
    onSuccess: async ({ id }) => {
      await queries.invalidateQueries({ queryKey: ['received'] });
      navigate(`/purchasing/invoices/${id}`);
    },
  });
  return (
    <>
      <PurchasingNav />
      <div className="title-row">
        <h1>Invoices from suppliers</h1>
        {canEdit && (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              accept=".xml,application/xml,text/xml"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) upload.mutate(file);
              }}
            />
            <button className="primary" onClick={() => picker.current?.click()} disabled={upload.isPending}>
              Add an XML file
            </button>
          </>
        )}
      </div>
      <FormError error={upload.error} />
      <div className="filters">
        <input
          type="search"
          aria-label="Search"
          placeholder="Number, supplier or order"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Every status</option>
          {Object.entries(DECISIONS).map(([code, { label }]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {data?.length === 0 ? (
        <p className="empty-list">
          {search || status
            ? 'No invoice fits this filter.'
            : country === 'AE'
              ? 'Nothing yet. Invoices that the provider brings appear here by themselves.'
              : 'Nothing yet. Add the XML file that your supplier sent you.'}
        </p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Number</th>
                <th>Supplier</th>
                <th>Order</th>
                <th>Status</th>
                <th>Issued</th>
                <th className="number">Total</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link to={`/purchasing/invoices/${row.id}`}>{row.number}</Link>
                    {row.type === 'credit_note' && <div className="second">Credit note</div>}
                  </td>
                  <td>
                    <bdi>{row.supplierName}</bdi>
                  </td>
                  <td>{row.orderNumber ?? <span className="second">None</span>}</td>
                  <td>
                    <span className={`status ${DECISIONS[row.status].tone}`}>
                      {DECISIONS[row.status].label}
                    </span>
                    {row.status === 'waiting' && (row.warnings > 0 || row.differences > 0) && (
                      <div className="second">
                        {[
                          row.warnings > 0 &&
                            `${row.warnings} ${row.warnings === 1 ? 'warning' : 'warnings'}`,
                          row.differences > 0 &&
                            `${row.differences} ${row.differences === 1 ? 'difference' : 'differences'}`,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </div>
                    )}
                  </td>
                  <td className="nowrap">{showDate(row.issueDate)}</td>
                  <td className="number">{showMoney(row.grandTotal, row.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
