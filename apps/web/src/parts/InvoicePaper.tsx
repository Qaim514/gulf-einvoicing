import { LOCAL_CURRENCY } from '@gulf/core/browser';
import { showDate, showMoney, showNumber, showPrice } from '../format';
import type { Details, PartyFields } from '../types';

function PartyBlock({ label, party }: { label: string; party: PartyFields | null }) {
  if (!party) return null;
  return (
    <div>
      <div className="second">{label}</div>
      <strong>
        <bdi>{party.legalName}</bdi>
      </strong>
      {party.taxNumber && <div>Tax number {party.taxNumber}</div>}
      <div>
        <bdi>
          {[party.buildingNumber, party.street, party.district, party.city, party.postalCode]
            .filter(Boolean)
            .join(', ')}
        </bdi>
      </div>
    </div>
  );
}

/** The invoice as a sheet of paper. The answer of the authority is stamped on it. */
export function InvoicePaper({
  details,
  stamp,
}: {
  details: Details;
  stamp: { label: string; tone: string } | null;
}) {
  const { invoice, lines, company, customer } = details;
  const local = LOCAL_CURRENCY[company.country];
  const title =
    invoice.type === 'credit_note'
      ? 'Tax credit note'
      : company.country === 'SA' && invoice.buyerType === 'consumer'
        ? 'Simplified tax invoice'
        : 'Tax invoice';
  return (
    <article className="paper invoice">
      {stamp && (
        <div className={`stamp ${stamp.tone}`} key={stamp.label}>
          {stamp.label}
        </div>
      )}
      <h2>{title}</h2>
      <dl className="facts">
        <dt>Number</dt>
        <dd>{invoice.number ?? 'Given when you send it'}</dd>
        {invoice.issueDate && (
          <>
            <dt>Issued</dt>
            <dd>{showDate(invoice.issueDate)}</dd>
          </>
        )}
        {invoice.supplyDate && (
          <>
            <dt>Supplied</dt>
            <dd>{showDate(invoice.supplyDate)}</dd>
          </>
        )}
        {invoice.orderReference && (
          <>
            <dt>Your order</dt>
            <dd>{invoice.orderReference}</dd>
          </>
        )}
        {invoice.dueDate && (
          <>
            <dt>Due</dt>
            <dd>{showDate(invoice.dueDate)}</dd>
          </>
        )}
      </dl>
      <div className="parties">
        <PartyBlock label="From" party={invoice.sellerSnapshot ?? company} />
        <PartyBlock label="To" party={invoice.buyerSnapshot ?? customer} />
      </div>
      {lines.length === 0 ? (
        <p className="empty-list">No lines yet.</p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th className="number">Quantity</th>
                <th className="number">Price</th>
                <th className="number">Tax</th>
                <th className="number">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td>
                    <bdi>{line.name}</bdi>
                    {Number(line.discountAmount) > 0 && (
                      <div className="second">Discount {showMoney(line.discountAmount)}</div>
                    )}
                  </td>
                  <td className="number">{showNumber(line.quantity)}</td>
                  <td className="number">{showPrice(line.unitPrice)}</td>
                  <td className="number">
                    {line.taxCategory === 'S' ? `${showNumber(line.taxRate)}%` : 'None'}
                  </td>
                  <td className="number">{showMoney(line.netAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className="totals">
        <dt>Without tax</dt>
        <dd>{showMoney(invoice.taxableTotal, invoice.currency)}</dd>
        <dt>Tax</dt>
        <dd>{showMoney(invoice.taxTotal, invoice.currency)}</dd>
        <dt className="grand">Total</dt>
        <dd className="grand">{showMoney(invoice.grandTotal, invoice.currency)}</dd>
        {invoice.currency !== local && (
          <>
            <dt>Tax in {local}</dt>
            <dd>{showMoney(invoice.taxTotalLocal, local)}</dd>
          </>
        )}
      </dl>
      {invoice.note && <p>{invoice.note}</p>}
    </article>
  );
}
