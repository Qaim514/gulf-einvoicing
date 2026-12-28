import QRCode from 'qrcode';
import { localDateTime } from '@gulf/core/browser';
import { showMoney, showNumber, showPrice } from '../format';
import { EditDialog } from '../parts/EditDialog';
import type { Sale, Shop } from './till';

/** The code that ZATCA's own phone app reads. It proves the invoice without internet. */
function Qr({ text }: { text: string }) {
  // The text is long. The lowest correction level gives the largest dots, which small printers need.
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'L' }).modules;
  let path = '';
  for (let at = 0; at < data.length; at += 1)
    if (data[at]) path += `M${at % size} ${Math.floor(at / size)}h1v1h-1z`;
  return (
    <svg
      className="qr"
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR code of this invoice"
    >
      <rect x={-4} y={-4} width={size + 8} height={size + 8} fill="#fff" />
      <path d={path} />
    </svg>
  );
}

export function Receipt({ sale, shop, onClose }: { sale: Sale; shop: Shop; onClose: () => void }) {
  const { seller } = shop.server;
  const { date, time } = localDateTime('SA', new Date(sale.soldAt));
  return (
    <EditDialog title="Invoice" onClose={onClose}>
      <article className="receipt">
        <h3>
          Simplified tax invoice
          <span lang="ar" dir="rtl">
            فاتورة ضريبية مبسطة
          </span>
        </h3>
        <p>
          <strong>
            <bdi>{seller.legalName}</bdi>
          </strong>
          <br />
          <bdi>{[seller.buildingNumber, seller.street, seller.city].filter(Boolean).join(', ')}</bdi>
          <br />
          Tax number {seller.taxNumber}
        </p>
        <p>
          {sale.number}
          <br />
          {date} {time}
        </p>
        <table>
          <tbody>
            {sale.lines.map((line, index) => (
              <tr key={index}>
                <td>
                  <bdi>{line.name}</bdi>
                  <div className="second">
                    {showNumber(line.quantity)} × {showPrice(line.unitPrice)}
                  </div>
                </td>
                <td className="number">{showMoney(line.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="totals">
          <dt>Without tax</dt>
          <dd>{showMoney(sale.taxable)}</dd>
          <dt>Tax</dt>
          <dd>{showMoney(sale.tax)}</dd>
          <dt className="grand">Total</dt>
          <dd className="grand">{showMoney(sale.total, 'SAR')}</dd>
          <dt>Paid</dt>
          <dd>{sale.payment === '10' ? 'Cash' : 'Card'}</dd>
        </dl>
        <Qr text={sale.qr} />
      </article>
      <div className="actions end">
        <button onClick={() => window.print()}>Print</button>
        <button className="primary" onClick={onClose}>
          Next sale
        </button>
      </div>
    </EditDialog>
  );
}
