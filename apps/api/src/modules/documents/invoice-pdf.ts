import type { ReadInvoice } from '@gulf/core';
import QRCode from 'qrcode';
import { Page } from './pdf-text.js';

export interface PdfOptions {
  country: 'SA' | 'AE';
  isCreditNote: boolean;
  isConsumer: boolean;
  sellerNameAr: string | null;
  /** Shown in a red box, for example when the invoice is not accepted yet. */
  notice: string | null;
}

const GREY = '#5c666f';

export async function makePdf(data: ReadInvoice, options: PdfOptions): Promise<Buffer> {
  const page = new Page();
  const [title, titleAr] = options.isCreditNote
    ? ['Tax credit note', 'إشعار دائن ضريبي']
    : options.isConsumer
      ? ['Simplified tax invoice', 'فاتورة ضريبية مبسطة']
      : ['Tax invoice', 'فاتورة ضريبية'];

  page.text(title, page.left, { size: 20, bold: true });
  page.text(titleAr, page.left, { size: 16, bold: true, align: 'right', y: page.y + 3 });
  page.y += 34;
  if (options.notice) {
    page.doc.rect(page.left, page.y, page.right - page.left, 22).fill('#fdecea');
    page.text(options.notice, page.left + 8, { bold: true, color: '#a3261c', y: page.y + 5 });
    page.y += 32;
  }

  const facts: [string, string][] = [
    ['Number', data.number],
    ['Issued', [data.issueDate, data.issueTime?.slice(0, 5)].filter(Boolean).join(' ')],
    ...(data.dueDate ? ([['Due', data.dueDate]] as [string, string][]) : []),
    ['ID', data.uuid],
  ];
  const top = page.y;
  for (const [label, value] of facts) {
    page.text(label, page.left, { color: GREY });
    page.text(value, page.left + 60, { bold: label === 'Number', width: 260 });
    page.y += 15;
  }
  if (data.qr) {
    const qr = await QRCode.toBuffer(data.qr, { errorCorrectionLevel: 'M', margin: 0, scale: 6 });
    page.doc.image(qr, page.right - 118, top, { width: 118 });
    page.y = Math.max(page.y, top + 128);
  }

  page.y += 8;
  const middle = page.left + (page.right - page.left) / 2 + 8;
  const partyTop = page.y;
  const drawParty = (
    label: string,
    party: NonNullable<ReadInvoice['buyer']>,
    x: number,
    extra?: string | null,
  ): number => {
    const width = middle - page.left - 20;
    page.y = partyTop;
    page.text(label, x, { color: GREY, width });
    for (const [value, bold] of [
      [party.name, true],
      [extra, true],
      [party.taxNumber && `Tax number ${party.taxNumber}`, false],
      [party.address, false],
    ] as [string | null | undefined, boolean][]) {
      if (!value) continue;
      page.y += 14;
      page.text(value, x, { bold, width });
    }
    return page.y + 24;
  };
  const sellerEnd = drawParty('From', data.seller, page.left, options.sellerNameAr);
  const buyerEnd = data.buyer ? drawParty('To', data.buyer, middle) : partyTop;
  page.y = Math.max(sellerEnd, buyerEnd);

  const columns = {
    quantity: page.left + 210,
    price: page.left + 290,
    rate: page.left + 370,
    net: page.left + 420,
  };
  const header = (): void => {
    page.text('Item', page.left, { color: GREY });
    page.text('Quantity', columns.quantity, { color: GREY, align: 'right', width: 70 });
    page.text('Price', columns.price, { color: GREY, align: 'right', width: 70 });
    page.text('Tax', columns.rate, { color: GREY, align: 'right', width: 45 });
    page.text(`Amount ${data.currency}`, columns.net, {
      color: GREY,
      align: 'right',
      width: page.right - columns.net,
    });
    page.y += 16;
    page.rule();
    page.y += 6;
  };
  header();
  for (const line of data.lines) {
    if (page.need(20)) header();
    page.text(line.name, page.left, { width: 200 });
    page.text(`${line.quantity} ${line.unitCode}`, columns.quantity, { align: 'right', width: 70 });
    page.text(line.unitPrice, columns.price, { align: 'right', width: 70 });
    page.text(line.taxRate ? `${line.taxRate}%` : 'none', columns.rate, { align: 'right', width: 45 });
    page.text(line.net, columns.net, { align: 'right', width: page.right - columns.net });
    page.y += 17;
  }

  page.need(90);
  page.y += 4;
  page.rule();
  page.y += 10;
  const totals: [string, string, boolean][] = [
    ['Without tax', data.taxable, false],
    ['Tax', data.tax, false],
    ['Total', data.total, true],
  ];
  if (data.payable !== data.total) totals.push(['To pay', data.payable, true]);
  for (const [label, value, bold] of totals) {
    page.text(label, columns.price, { bold, size: bold ? 11 : 9 });
    page.text(`${value} ${data.currency}`, columns.rate, {
      bold,
      size: bold ? 11 : 9,
      align: 'right',
      width: page.right - columns.rate,
    });
    page.y += bold ? 19 : 15;
  }
  page.need(30);
  page.y += 14;
  page.text('Made by a portfolio project for testing. This is not a real tax invoice.', page.left, {
    size: 8,
    color: GREY,
  });
  return page.finish();
}
