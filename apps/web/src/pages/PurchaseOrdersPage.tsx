import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api';
import { showDate, showMoney } from '../format';
import { PurchasingNav } from '../parts/Tabs';
import { useCanEdit } from '../session';

export interface OrderRow {
  id: string;
  number: string;
  currency: string;
  orderDate: string;
  closedAt: string | null;
  supplierId: string;
  supplierName: string;
  total: string;
  approved: string;
}

export function PurchaseOrdersPage() {
  const canEdit = useCanEdit();
  const { data } = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => api.get<OrderRow[]>('/purchase-orders'),
  });
  return (
    <>
      <PurchasingNav />
      <div className="title-row">
        <h1>Purchase orders</h1>
        {canEdit && (
          <Link className="button primary" to="/purchasing/orders/new">
            New order
          </Link>
        )}
      </div>
      <p>Invoices from suppliers are compared with these orders, line by line.</p>
      {data?.length === 0 ? (
        <p className="empty-list">No orders yet.</p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Number</th>
                <th>Supplier</th>
                <th>Ordered on</th>
                <th className="number">Ordered, without tax</th>
                <th className="number">Approved so far</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link to={`/purchasing/orders/${row.id}`}>{row.number}</Link>
                    {row.closedAt && <div className="second">Closed</div>}
                  </td>
                  <td>
                    <bdi>{row.supplierName}</bdi>
                  </td>
                  <td className="nowrap">{showDate(row.orderDate)}</td>
                  <td className="number">{showMoney(row.total, row.currency)}</td>
                  <td className="number">{showMoney(row.approved, row.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
