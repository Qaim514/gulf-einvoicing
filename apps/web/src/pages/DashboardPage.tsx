import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api';
import { timeLeft } from '../format';
import { DeadlineLine, type Waiting } from '../parts/DeadlineLine';
import { useSession } from '../session';
import type { AttentionItem, InvoiceStatus } from '../types';

interface Dashboard {
  counts: Record<InvoiceStatus, number>;
  waiting: Waiting[];
  attention: AttentionItem[];
  received: { waiting: number; warnings: number };
}
const PROBLEMS = {
  late: { label: 'Late', tone: 'bad' },
  rejected: { label: 'Rejected', tone: 'bad' },
  nearly_late: { label: 'Nearly late', tone: 'wait' },
  silent: { label: 'No reply yet', tone: 'wait' },
} as const;

const explain = (item: AttentionItem): string => {
  if (item.detail) return item.detail;
  if (item.problem === 'silent')
    return `Sent ${item.tries} ${item.tries === 1 ? 'time' : 'times'}. The same file goes again by itself.`;
  if (item.problem === 'late') return 'The time limit has passed. Send it as soon as you can.';
  return 'Not accepted yet.';
};

export function DashboardPage() {
  const { country } = useSession();
  const { data } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<Dashboard>('/reports/dashboard'),
    refetchInterval: 5_000,
  });
  if (!data) return null;
  const { counts, attention, waiting, received } = data;
  const isNew = received.waiting === 0 && Object.values(counts).every((count) => count === 0);
  if (isNew)
    return (
      <section className="empty">
        <h1>Make your first invoice</h1>
        <p>Add a customer, write the lines and send it. The test provider answers in a moment.</p>
        <Link className="button primary" to="/invoices/new">
          New invoice
        </Link>
      </section>
    );
  return (
    <>
      <h1>
        {attention.length === 0
          ? 'Nothing needs you right now'
          : attention.length === 1
            ? '1 invoice needs you'
            : `${attention.length} invoices need you`}
      </h1>
      <DeadlineLine waiting={waiting} hours={country === 'SA' ? 24 : 14 * 24} />
      {received.waiting > 0 && (
        <p className={`notice ${received.warnings > 0 ? 'wait' : 'plain'}`}>
          <span>
            {received.waiting === 1
              ? '1 invoice from a supplier waits'
              : `${received.waiting} invoices from suppliers wait`}{' '}
            for a decision{received.warnings > 0 && `, ${received.warnings} with a warning`}.
          </span>
          <Link to="/purchasing/invoices">Open them</Link>
        </p>
      )}
      {attention.length > 0 && (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Problem</th>
                <th>What happened</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {attention.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Link to={`/invoices/${item.id}`}>{item.number}</Link>
                    <div className="second">{item.customerName ?? 'Consumer'}</div>
                  </td>
                  <td>
                    <span className={`status ${PROBLEMS[item.problem].tone}`}>
                      {PROBLEMS[item.problem].label}
                    </span>
                  </td>
                  <td className="long">{explain(item)}</td>
                  <td className="nowrap">
                    {item.sendDeadlineAt ? timeLeft(item.sendDeadlineAt) : 'No limit'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h2>All invoices</h2>
      <ul className="counts">
        {(
          [
            ['draft', counts.draft === 1 ? 'draft' : 'drafts'],
            ['issued', 'on the way'],
            ['accepted', 'accepted'],
            ['rejected', 'rejected'],
          ] as const
        ).map(([status, label]) => (
          <li key={status}>
            <Link to={`/invoices?status=${status}`}>
              <strong>{counts[status].toLocaleString('en')}</strong> {label}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
