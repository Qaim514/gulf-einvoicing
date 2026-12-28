import { DOMParser, type Element } from '@xmldom/xmldom';
import QRCode from 'qrcode';
import { Page } from './pdf-text.js';

export interface PdfLine {
  name: string;
  quantity: string;
  unitCode: string;
  unitPrice: string;
  taxRate: string | null;
  net: string;
}
export interface PdfData {
  number: string;
  uuid: string;
  issueDate: string;
  issueTime: string | null;
  dueDate: string | null;
  currency: string;
  seller: { name: string; taxNumber: string | null; address: string };
  buyer: { name: string; taxNumber: string | null; address: string } | null;
  lines: PdfLine[];
  taxable: string;
  tax: string;
  total: string;
  payable: string;
  qr: string | null;
}

const children = (parent: Element, tag: string): Element[] =>
  Array.from(parent.childNodes).filter(
    (node): node is Element => node.nodeType === 1 && (node as Element).tagName === tag,
  );
/** Follows a path of direct children, so a name deeper in the file is never picked by mistake. */
const find = (parent: Element | undefined, path: string): Element | undefined =>
  path.split('/').reduce<Element | undefined>((at, tag) => at && children(at, tag)[0], parent);
const read = (parent: Element | undefined, path: string): string | null =>
  find(parent, path)?.textContent?.trim() || null;

/** Reads what the PDF shows from the official file itself, so the two can never differ. */
export function readInvoiceXml(xml: string): PdfData {
  const root = new DOMParser().parseFromString(xml, 'text/xml').documentElement as unknown as Element;
  const isCredit = root.tagName === 'CreditNote';
  const party = (path: string) => {
    const at = find(root, `${path}/cac:Party`);
    const name = read(at, 'cac:PartyLegalEntity/cbc:RegistrationName');
    if (!name) return null;
    const address = find(at, 'cac:PostalAddress');
    const parts = [
      'cbc:BuildingNumber',
      'cbc:StreetName',
      'cbc:CitySubdivisionName',
      'cbc:CityName',
      'cbc:PostalZone',
      'cbc:CountrySubentity',
      'cac:Country/cbc:IdentificationCode',
    ];
    return {
      name,
      taxNumber: read(at, 'cac:PartyTaxScheme/cbc:CompanyID'),
      address: parts
        .map((part) => read(address, part))
        .filter(Boolean)
        .join(', '),
    };
  };
  const currency = read(root, 'cbc:DocumentCurrencyCode')!;
  const taxTotal = children(root, 'cac:TaxTotal').find(
    (one) => find(one, 'cbc:TaxAmount')?.getAttribute('currencyID') === currency,
  );
  const totals = find(root, 'cac:LegalMonetaryTotal');
  const qr = children(root, 'cac:AdditionalDocumentReference').find((one) => read(one, 'cbc:ID') === 'QR');
  return {
    number: read(root, 'cbc:ID')!,
    uuid: read(root, 'cbc:UUID')!,
    issueDate: read(root, 'cbc:IssueDate')!,
    issueTime: read(root, 'cbc:IssueTime'),
    dueDate: read(root, 'cbc:DueDate') ?? read(root, 'cac:PaymentMeans/cbc:PaymentDueDate'),
    currency,
    seller: party('cac:AccountingSupplierParty')!,
    buyer: party('cac:AccountingCustomerParty'),
    lines: children(root, isCredit ? 'cac:CreditNoteLine' : 'cac:InvoiceLine').map((line) => {
      const quantity = children(line, 'cbc:InvoicedQuantity')[0] ?? children(line, 'cbc:CreditedQuantity')[0];
      return {
        name: read(line, 'cac:Item/cbc:Name') ?? '',
        quantity: quantity?.textContent ?? '',
        unitCode: quantity?.getAttribute('unitCode') ?? '',
        unitPrice: read(line, 'cac:Price/cbc:PriceAmount') ?? '',
        taxRate: read(line, 'cac:Item/cac:ClassifiedTaxCategory/cbc:Percent'),
        net: read(line, 'cbc:LineExtensionAmount') ?? '',
      };
    }),
    taxable: read(totals, 'cbc:TaxExclusiveAmount')!,
    tax: read(taxTotal, 'cbc:TaxAmount') ?? '0.00',
    total: read(totals, 'cbc:TaxInclusiveAmount')!,
    payable: read(totals, 'cbc:PayableAmount')!,
    qr: read(qr, 'cac:Attachment/cbc:EmbeddedDocumentBinaryObject'),
  };
}

export interface PdfOptions {
  country: 'SA' | 'AE';
  isCreditNote: boolean;
  isConsumer: boolean;
  sellerNameAr: string | null;
  /** Shown in a red box, for example when the invoice is not accepted yet. */
  notice: string | null;
}

const GREY = '#5c666f';

export async function makePdf(data: PdfData, options: PdfOptions): Promise<Buffer> {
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
    party: NonNullable<PdfData['buyer']>,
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
