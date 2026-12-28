import { reasonText, UAE_ADDRESS_SCHEME, uaeTin } from '../codes.js';
import { dec, money, plain } from '../money.js';
import { groupTax } from '../tax.js';
import type { InvoiceLine, InvoiceModel, Party } from '../types.js';
import { leaf, node, root, taxScheme } from '../xml/builder.js';

export const PINT_AE = {
  customization: 'urn:peppol:pint:billing-1@ae-1',
  profile: 'urn:peppol:bis:billing',
} as const;

const amount = (name: string, value: string, currency: string): string =>
  leaf(name, money(value), { currencyID: currency });
/** Exempt and out-of-scope lines must not show a rate at all. */
const rate = (category: string, value: string): string | null =>
  category === 'E' || category === 'O' ? null : money(value);

function party(data: Party, isSeller: boolean): string {
  const scheme = isSeller ? UAE_ADDRESS_SCHEME : data.electronicAddressScheme;
  const address = isSeller ? uaeTin(data.taxNumber ?? '') : data.electronicAddress;
  return node(
    'cac:Party',
    leaf('cbc:EndpointID', address, { schemeID: scheme }),
    node(
      'cac:PostalAddress',
      leaf('cbc:StreetName', data.street),
      leaf('cbc:AdditionalStreetName', data.district),
      leaf('cbc:CityName', data.city),
      leaf('cbc:PostalZone', data.postalCode),
      leaf('cbc:CountrySubentity', data.regionCode),
      node('cac:Country', leaf('cbc:IdentificationCode', data.country)),
    ),
    data.taxNumber && node('cac:PartyTaxScheme', leaf('cbc:CompanyID', data.taxNumber), taxScheme()),
    node(
      'cac:PartyLegalEntity',
      leaf('cbc:RegistrationName', data.legalName),
      leaf('cbc:CompanyID', data.registrationNumber, {
        schemeAgencyID: data.registrationScheme,
        schemeAgencyName: data.registrationAuthority,
      }),
    ),
  );
}

function line(data: InvoiceLine, index: number, invoice: InvoiceModel): string {
  const isCredit = invoice.type === 'credit_note';
  const { currency } = invoice;
  return node(
    isCredit ? 'cac:CreditNoteLine' : 'cac:InvoiceLine',
    leaf('cbc:ID', index + 1),
    leaf(isCredit ? 'cbc:CreditedQuantity' : 'cbc:InvoicedQuantity', plain(data.quantity), {
      unitCode: data.unitCode,
    }),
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
      'cac:Item',
      leaf('cbc:Description', data.description),
      leaf('cbc:Name', data.name),
      // Version 1.0.4 of the rules asked for this code. Since 1.0.5 it is optional.
      node(
        'cac:AdditionalItemIdentification',
        leaf('cbc:ID', data.kind === 'service' ? data.classificationCode : null, { schemeID: 'SAC' }),
      ),
      node(
        'cac:CommodityClassification',
        leaf('cbc:CommodityCode', data.kind === 'goods' ? 'G' : 'S'),
        leaf('cbc:ItemClassificationCode', data.kind === 'goods' ? data.classificationCode : null, {
          listID: 'HS',
        }),
      ),
      node(
        'cac:ClassifiedTaxCategory',
        leaf('cbc:ID', data.taxCategory),
        leaf('cbc:Percent', rate(data.taxCategory, data.taxRate)),
        leaf('cbc:TaxExemptionReasonCode', data.taxCategory === 'E' ? data.taxReasonCode : null),
        taxScheme(),
      ),
    ),
    node(
      'cac:Price',
      leaf('cbc:PriceAmount', plain(data.unitPrice), { currencyID: currency }),
      leaf('cbc:BaseQuantity', '1', { unitCode: data.unitCode }),
      node(
        'cac:AllowanceCharge',
        leaf('cbc:ChargeIndicator', 'false'),
        leaf('cbc:Amount', '0', { currencyID: currency }),
        leaf('cbc:BaseAmount', plain(data.unitPrice), { currencyID: currency }),
      ),
    ),
    // The standard asks for the "total amount payable" of the line in AED, which I read as including tax.
    node(
      'cac:ItemPriceExtension',
      amount('cbc:Amount', data.totalAmountLocal, 'AED'),
      data.taxCategory !== 'E' && node('cac:TaxTotal', amount('cbc:TaxAmount', data.taxAmountLocal, 'AED')),
    ),
  );
}

export function buildUaeXml(invoice: InvoiceModel): string {
  const { currency, totals } = invoice;
  const isCredit = invoice.type === 'credit_note';
  const isForeign = currency !== 'AED';
  const typeCode = leaf(
    isCredit ? 'cbc:CreditNoteTypeCode' : 'cbc:InvoiceTypeCode',
    isCredit ? '381' : '380',
  );
  return root(
    isCredit ? 'CreditNote' : 'Invoice',
    leaf('cbc:CustomizationID', PINT_AE.customization),
    leaf('cbc:ProfileID', PINT_AE.profile),
    leaf('cbc:ProfileExecutionID', invoice.transactionType),
    leaf('cbc:ID', invoice.number),
    leaf('cbc:UUID', invoice.uuid),
    leaf('cbc:IssueDate', invoice.issueDate),
    leaf('cbc:IssueTime', `${invoice.issueTime}+04:00`),
    !isCredit && leaf('cbc:DueDate', invoice.dueDate),
    typeCode,
    leaf('cbc:Note', invoice.note),
    leaf('cbc:DocumentCurrencyCode', currency),
    isForeign && leaf('cbc:TaxCurrencyCode', 'AED'),
    isCredit &&
      node(
        'cac:DiscrepancyResponse',
        leaf('cbc:ResponseCode', invoice.creditReasonCode),
        leaf('cbc:Description', invoice.creditReason),
      ),
    node('cac:OrderReference', leaf('cbc:ID', invoice.orderReference)),
    isCredit &&
      invoice.creditReasonCode !== 'VD' &&
      node(
        'cac:BillingReference',
        node(
          'cac:InvoiceDocumentReference',
          leaf('cbc:ID', invoice.originalNumber),
          leaf('cbc:IssueDate', invoice.originalIssueDate),
        ),
      ),
    isForeign &&
      node(
        'cac:AdditionalDocumentReference',
        leaf('cbc:ID', 'AED'),
        leaf('cbc:DocumentTypeCode', 'aedtotal-incl-vat'),
        leaf('cbc:DocumentDescription', money(totals.grandTotalLocal)),
      ),
    node('cac:AccountingSupplierParty', party(invoice.seller, true)),
    invoice.buyer && node('cac:AccountingCustomerParty', party(invoice.buyer, false)),
    node('cac:Delivery', leaf('cbc:ActualDeliveryDate', invoice.supplyDate)),
    !isCredit &&
      node(
        'cac:PaymentMeans',
        leaf('cbc:PaymentMeansCode', invoice.paymentMeansCode),
        node(
          'cac:PayeeFinancialAccount',
          leaf('cbc:ID', invoice.paymentMeansCode === '30' ? invoice.seller.bankAccount : null),
        ),
      ),
    isForeign &&
      node(
        'cac:TaxExchangeRate',
        leaf('cbc:SourceCurrencyCode', currency),
        leaf('cbc:TargetCurrencyCode', 'AED'),
        leaf('cbc:CalculationRate', plain(invoice.exchangeRate)),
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
            leaf('cbc:Percent', rate(group.category, group.rate)),
            leaf('cbc:TaxExemptionReasonCode', group.category === 'E' ? group.reasonCode : null),
            leaf(
              'cbc:TaxExemptionReason',
              group.category === 'E' && group.reasonCode ? reasonText('AE', group.reasonCode) : null,
            ),
            taxScheme(),
          ),
        ),
      ),
    ),
    isForeign && node('cac:TaxTotal', amount('cbc:TaxAmount', totals.taxTotalLocal, 'AED')),
    node(
      'cac:LegalMonetaryTotal',
      amount('cbc:LineExtensionAmount', totals.lineTotal, currency),
      amount('cbc:TaxExclusiveAmount', totals.taxableTotal, currency),
      amount('cbc:TaxInclusiveAmount', totals.grandTotal, currency),
      amount('cbc:PayableAmount', totals.grandTotal, currency),
    ),
    invoice.lines.map((data, index) => line(data, index, invoice)),
  );
}
