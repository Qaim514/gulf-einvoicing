import { DOMParser, type Element } from '@xmldom/xmldom';

export interface ReadParty {
  name: string;
  taxNumber: string | null;
  registrationNumber: string | null;
  address: string;
}
export interface ReadLine {
  name: string;
  quantity: string;
  unitCode: string;
  unitPrice: string;
  taxRate: string | null;
  taxCategory: string | null;
  /** Why a line has no tax. A Saudi file says it once for each kind of tax. */
  taxReasonCode: string | null;
  discount: string;
  net: string;
}
/** What an official file says, for showing it and for comparing it with something else. */
export interface ReadInvoice {
  isCreditNote: boolean;
  number: string;
  uuid: string;
  issueDate: string;
  issueTime: string | null;
  dueDate: string | null;
  currency: string;
  /** The number of the customer's purchase order. */
  orderReference: string | null;
  paymentMeansCode: string | null;
  bankAccount: string | null;
  seller: ReadParty;
  buyer: ReadParty | null;
  lines: ReadLine[];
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

export class UnreadableInvoice extends Error {}

/** Reads an invoice or credit note in the official XML format of either country. */
export function readInvoiceXml(xml: string): ReadInvoice {
  // An official invoice has no document type. One in a file is a known way to attack an XML reader.
  if (/<!DOCTYPE/i.test(xml)) throw new UnreadableInvoice('This XML file has a part that is not allowed.');
  let root: Element;
  try {
    root = new DOMParser({
      onError: (level, message) => {
        if (level !== 'warning') throw new UnreadableInvoice(message);
      },
    }).parseFromString(xml, 'text/xml').documentElement as unknown as Element;
  } catch {
    throw new UnreadableInvoice('This is not a complete XML file.');
  }
  if (root?.tagName !== 'Invoice' && root?.tagName !== 'CreditNote')
    throw new UnreadableInvoice('This XML file is not an invoice.');
  const need = (value: string | null | undefined, what: string): string => {
    if (!value) throw new UnreadableInvoice(`This invoice has no ${what}.`);
    return value;
  };
  const isCredit = root.tagName === 'CreditNote' || read(root, 'cbc:InvoiceTypeCode') === '381';
  const party = (path: string): ReadParty | null => {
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
      registrationNumber:
        read(at, 'cac:PartyIdentification/cbc:ID') ?? read(at, 'cac:PartyLegalEntity/cbc:CompanyID'),
      address: parts
        .map((part) => read(address, part))
        .filter(Boolean)
        .join(', '),
    };
  };
  const currency = need(read(root, 'cbc:DocumentCurrencyCode'), 'currency');
  const taxTotal = children(root, 'cac:TaxTotal').find(
    (one) => find(one, 'cbc:TaxAmount')?.getAttribute('currencyID') === currency,
  );
  const totals = find(root, 'cac:LegalMonetaryTotal');
  const qr = children(root, 'cac:AdditionalDocumentReference').find((one) => read(one, 'cbc:ID') === 'QR');
  const seller = party('cac:AccountingSupplierParty');
  if (!seller) throw new UnreadableInvoice('This invoice has no seller.');
  const lines = [...children(root, 'cac:InvoiceLine'), ...children(root, 'cac:CreditNoteLine')];
  const reasons = new Map(
    (taxTotal ? children(taxTotal, 'cac:TaxSubtotal') : []).map((group) => [
      read(group, 'cac:TaxCategory/cbc:ID'),
      read(group, 'cac:TaxCategory/cbc:TaxExemptionReasonCode'),
    ]),
  );
  return {
    isCreditNote: isCredit,
    number: need(read(root, 'cbc:ID'), 'number'),
    uuid: need(read(root, 'cbc:UUID'), 'ID'),
    issueDate: need(read(root, 'cbc:IssueDate'), 'issue date'),
    issueTime: read(root, 'cbc:IssueTime'),
    dueDate: read(root, 'cbc:DueDate') ?? read(root, 'cac:PaymentMeans/cbc:PaymentDueDate'),
    currency,
    orderReference: read(root, 'cac:OrderReference/cbc:ID'),
    paymentMeansCode: read(root, 'cac:PaymentMeans/cbc:PaymentMeansCode'),
    bankAccount: read(root, 'cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:ID'),
    seller,
    buyer: party('cac:AccountingCustomerParty'),
    lines: lines.map((line) => {
      const category = read(line, 'cac:Item/cac:ClassifiedTaxCategory/cbc:ID');
      const quantity = children(line, 'cbc:InvoicedQuantity')[0] ?? children(line, 'cbc:CreditedQuantity')[0];
      return {
        name: read(line, 'cac:Item/cbc:Name') ?? '',
        quantity: quantity?.textContent ?? '',
        unitCode: quantity?.getAttribute('unitCode') ?? '',
        unitPrice: read(line, 'cac:Price/cbc:PriceAmount') ?? '',
        taxRate: read(line, 'cac:Item/cac:ClassifiedTaxCategory/cbc:Percent'),
        taxCategory: category,
        taxReasonCode:
          read(line, 'cac:Item/cac:ClassifiedTaxCategory/cbc:TaxExemptionReasonCode') ??
          reasons.get(category) ??
          null,
        discount: read(line, 'cac:AllowanceCharge/cbc:Amount') ?? '0',
        net: read(line, 'cbc:LineExtensionAmount') ?? '',
      };
    }),
    taxable: need(read(totals, 'cbc:TaxExclusiveAmount'), 'total without tax'),
    tax: read(taxTotal, 'cbc:TaxAmount') ?? '0.00',
    total: need(read(totals, 'cbc:TaxInclusiveAmount'), 'total'),
    payable: need(read(totals, 'cbc:PayableAmount'), 'amount to pay'),
    qr: read(qr, 'cac:Attachment/cbc:EmbeddedDocumentBinaryObject'),
  };
}
