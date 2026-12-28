export type Country = 'SA' | 'AE';
export type PartyType = 'business' | 'consumer';
export type InvoiceType = 'invoice' | 'credit_note';
export type ProductKind = 'goods' | 'service';
/** Standard, zero-rated, exempt, out of scope. */
export type TaxCategory = 'S' | 'Z' | 'E' | 'O';

export interface Party {
  legalName: string;
  taxNumber?: string | null;
  registrationScheme?: string | null;
  registrationNumber?: string | null;
  /** Who issued the registration. The UAE needs it for a trade licence. */
  registrationAuthority?: string | null;
  electronicAddressScheme?: string | null;
  electronicAddress?: string | null;
  street?: string | null;
  buildingNumber?: string | null;
  district?: string | null;
  city?: string | null;
  /** Emirate code in the UAE. */
  regionCode?: string | null;
  postalCode?: string | null;
  country: string;
  bankAccount?: string | null;
}

export interface LineInput {
  kind: ProductKind;
  name: string;
  description?: string | null;
  unitCode: string;
  /** Harmonized System code. The UAE needs it for goods. */
  classificationCode?: string | null;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxCategory: TaxCategory;
  taxRate: string;
  taxReasonCode?: string | null;
}

export interface InvoiceLine extends LineInput {
  netAmount: string;
  taxAmount: string;
  taxAmountLocal: string;
  /** Line amount with tax, in SAR or AED. */
  totalAmountLocal: string;
}

export interface Totals {
  lineTotal: string;
  discountTotal: string;
  taxableTotal: string;
  taxTotal: string;
  grandTotal: string;
  taxTotalLocal: string;
  grandTotalLocal: string;
}

/** Everything the rules and the XML builders need to know about one invoice. */
export interface InvoiceModel {
  country: Country;
  type: InvoiceType;
  buyerType: PartyType;
  /** Empty while the invoice is a draft. */
  number?: string | null;
  uuid?: string | null;
  issueDate: string;
  issueTime: string;
  supplyDate?: string | null;
  dueDate?: string | null;
  currency: string;
  exchangeRate: string;
  paymentMeansCode?: string | null;
  note?: string | null;
  /** The number of the customer's purchase order. */
  orderReference?: string | null;
  originalNumber?: string | null;
  originalIssueDate?: string | null;
  creditReasonCode?: string | null;
  creditReason?: string | null;
  /** UAE only: 8 digits of 0 or 1. */
  transactionType?: string | null;
  seller: Party;
  buyer?: Party | null;
  lines: InvoiceLine[];
  totals: Totals;
  /** Saudi chain. */
  counter?: number | null;
  previousHash?: string | null;
}

export const LOCAL_CURRENCY: Record<Country, string> = { SA: 'SAR', AE: 'AED' };
export const TIME_ZONE: Record<Country, string> = { SA: 'Asia/Riyadh', AE: 'Asia/Dubai' };
