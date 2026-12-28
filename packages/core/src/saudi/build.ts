import { reasonText } from '../codes.js';
import { dec, money, plain } from '../money.js';
import { groupTax } from '../tax.js';
import type { InvoiceLine, InvoiceModel, Party } from '../types.js';
import { leaf, node, root, taxScheme } from '../xml/builder.js';

/** The previous hash of the first document in a chain: base64 of the SHA-256 of "0", in hex. */
export const FIRST_HASH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';

const amount = (name: string, value: string, currency: string): string =>
  leaf(name, money(value), { currencyID: currency });

function party(data: Party): string {
  return node(
    'cac:Party',
    node(
      'cac:PartyIdentification',
      leaf('cbc:ID', data.registrationNumber, { schemeID: data.registrationScheme }),
    ),
    node(
      'cac:PostalAddress',
      leaf('cbc:StreetName', data.street),
      leaf('cbc:BuildingNumber', data.buildingNumber),
      leaf('cbc:CitySubdivisionName', data.district),
      leaf('cbc:CityName', data.city),
      leaf('cbc:PostalZone', data.postalCode),
      node('cac:Country', leaf('cbc:IdentificationCode', data.country)),
    ),
    // An export invoice must not carry the foreign tax number.
    node(
      'cac:PartyTaxScheme',
      leaf('cbc:CompanyID', data.country === 'SA' ? data.taxNumber : null),
      taxScheme(),
    ),
    node('cac:PartyLegalEntity', leaf('cbc:RegistrationName', data.legalName)),
  );
}

function line(data: InvoiceLine, index: number, currency: string): string {
  const withTax = dec(data.netAmount).plus(data.taxAmount);
  return node(
    'cac:InvoiceLine',
    leaf('cbc:ID', index + 1),
    leaf('cbc:InvoicedQuantity', plain(data.quantity), { unitCode: data.unitCode }),
    amount('cbc:LineExtensionAmount', data.netAmount, currency),
    dec(data.discountAmount).greaterThan(0) &&
      node(
        'cac:AllowanceCharge',
        leaf('cbc:ChargeIndicator', 'false'),
        leaf('cbc:AllowanceChargeReasonCode', '95'),
        leaf('cbc:AllowanceChargeReason', 'Discount'),
        amount('cbc:Amount', data.discountAmount, currency),
      ),
    node(
      'cac:TaxTotal',
      amount('cbc:TaxAmount', data.taxAmount, currency),
      amount('cbc:RoundingAmount', money(withTax), currency),
    ),
    node(
      'cac:Item',
      leaf('cbc:Name', data.name),
      node(
        'cac:ClassifiedTaxCategory',
        leaf('cbc:ID', data.taxCategory),
        leaf('cbc:Percent', money(data.taxRate)),
        taxScheme(),
      ),
    ),
    node('cac:Price', leaf('cbc:PriceAmount', plain(data.unitPrice), { currencyID: currency })),
  );
}

/**
 * Builds the unsigned Saudi file. Signing adds the QR code and the stamp later
 * and leaves every other byte as it is.
 */
export function buildSaudiXml(invoice: InvoiceModel): string {
  const { currency, totals, seller, buyer } = invoice;
  const isCredit = invoice.type === 'credit_note';
  const isExport = Boolean(buyer && buyer.country !== 'SA' && invoice.buyerType === 'business');
  const subtype = invoice.buyerType === 'business' ? '01' : '02';
  return root(
    'Invoice',
    leaf('cbc:ProfileID', 'reporting:1.0'),
    leaf('cbc:ID', invoice.number),
    leaf('cbc:UUID', invoice.uuid),
    leaf('cbc:IssueDate', invoice.issueDate),
    leaf('cbc:IssueTime', invoice.issueTime),
    leaf('cbc:InvoiceTypeCode', isCredit ? '381' : '388', { name: `${subtype}00${isExport ? '1' : '0'}00` }),
    leaf('cbc:Note', invoice.note),
    leaf('cbc:DocumentCurrencyCode', currency),
    leaf('cbc:TaxCurrencyCode', 'SAR'),
    node('cac:OrderReference', leaf('cbc:ID', invoice.orderReference)),
    node(
      'cac:BillingReference',
      node('cac:InvoiceDocumentReference', leaf('cbc:ID', invoice.originalNumber)),
    ),
    node('cac:AdditionalDocumentReference', leaf('cbc:ID', 'ICV'), leaf('cbc:UUID', invoice.counter)),
    node(
      'cac:AdditionalDocumentReference',
      leaf('cbc:ID', 'PIH'),
      node(
        'cac:Attachment',
        leaf('cbc:EmbeddedDocumentBinaryObject', invoice.previousHash, { mimeCode: 'text/plain' }),
      ),
    ),
    node('cac:AccountingSupplierParty', party(seller)),
    buyer
      ? node('cac:AccountingCustomerParty', party(buyer))
      : '<cac:AccountingCustomerParty></cac:AccountingCustomerParty>',
    node('cac:Delivery', leaf('cbc:ActualDeliveryDate', invoice.supplyDate)),
    node(
      'cac:PaymentMeans',
      leaf('cbc:PaymentMeansCode', invoice.paymentMeansCode ?? (isCredit ? '1' : null)),
      leaf('cbc:InstructionNote', isCredit ? invoice.creditReason : null),
      node(
        'cac:PayeeFinancialAccount',
        leaf('cbc:ID', !isCredit && invoice.paymentMeansCode === '30' ? seller.bankAccount : null),
      ),
    ),
    node(
      'cac:TaxTotal',
      amount('cbc:TaxAmount', totals.taxTotal, currency),
      groupTax(invoice.lines).map((group) =>
        node(
          'cac:TaxSubtotal',
          amount('cbc:TaxableAmount', group.taxable, currency),
          amount('cbc:TaxAmount', group.tax, currency),
          node(
            'cac:TaxCategory',
            leaf('cbc:ID', group.category),
            leaf('cbc:Percent', group.rate),
            leaf('cbc:TaxExemptionReasonCode', group.reasonCode),
            leaf('cbc:TaxExemptionReason', group.reasonCode && reasonText('SA', group.reasonCode)),
            taxScheme(),
          ),
        ),
      ),
    ),
    node('cac:TaxTotal', amount('cbc:TaxAmount', totals.taxTotalLocal, 'SAR')),
    node(
      'cac:LegalMonetaryTotal',
      amount('cbc:LineExtensionAmount', totals.lineTotal, currency),
      amount('cbc:TaxExclusiveAmount', totals.taxableTotal, currency),
      amount('cbc:TaxInclusiveAmount', totals.grandTotal, currency),
      amount('cbc:PrepaidAmount', '0', currency),
      amount('cbc:PayableAmount', totals.grandTotal, currency),
    ),
    invoice.lines.map((data, index) => line(data, index, currency)),
  );
}
