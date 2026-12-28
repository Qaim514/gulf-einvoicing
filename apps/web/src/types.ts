import type { InvoiceType, PartyType, ProductKind, TaxCategory } from '@gulf/core/browser';

export type InvoiceStatus = 'draft' | 'issued' | 'accepted' | 'rejected';
export type SendResult =
  'queued' | 'sending' | 'accepted' | 'accepted_with_warnings' | 'rejected' | 'no_reply';

export interface Session {
  userId: string;
  companyId: string;
  companyName: string;
  /** The company is a test company, with an invented tax number. */
  isTest: boolean;
  /** Set for a person who works in one branch only. */
  branchId: string | null;
  country: 'SA' | 'AE';
  role: 'owner' | 'accountant' | 'viewer';
  email: string;
  fullName: string;
}
export interface Address {
  street: string | null;
  buildingNumber: string | null;
  district: string | null;
  city: string | null;
  regionCode: string | null;
  postalCode: string | null;
}
export interface PartyFields extends Address {
  legalName: string;
  taxNumber: string | null;
  registrationScheme: string | null;
  registrationNumber: string | null;
  registrationAuthority: string | null;
}
export interface Company extends PartyFields {
  id: string;
  country: 'SA' | 'AE';
  legalNameAr: string | null;
  bankAccount: string | null;
}
export interface Branch extends Address {
  id: string;
  name: string;
  code: string;
  isMain: boolean;
  registrationNumber: string | null;
}
export interface Customer extends PartyFields {
  id: string;
  type: PartyType;
  email: string | null;
  country: string;
  warnings: { field: string; message: string }[];
}
export interface Product {
  id: string;
  kind: ProductKind;
  name: string;
  description: string | null;
  unitCode: string;
  unitPrice: string;
  taxCategory: TaxCategory;
  taxReasonCode: string | null;
  classificationCode: string | null;
}
export interface InvoiceRow {
  id: string;
  number: string | null;
  type: InvoiceType;
  status: InvoiceStatus;
  buyerType: PartyType;
  currency: string;
  grandTotal: string;
  issueDate: string | null;
  sendDeadlineAt: string | null;
  createdAt: string;
  customerName: string | null;
  branchName: string;
  sending: SendResult | null;
}
export interface Line {
  id: string;
  position: number;
  productId: string | null;
  kind: ProductKind;
  name: string;
  description: string | null;
  unitCode: string;
  classificationCode: string | null;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  netAmount: string;
  taxCategory: TaxCategory;
  taxRate: string;
  taxReasonCode: string | null;
  taxAmount: string;
}
export interface Invoice {
  id: string;
  branchId: string;
  type: InvoiceType;
  status: InvoiceStatus;
  number: string | null;
  customerId: string | null;
  buyerType: PartyType;
  creditReason: string | null;
  currency: string;
  exchangeRate: string;
  issueDate: string | null;
  supplyDate: string | null;
  dueDate: string | null;
  paymentMeansCode: string | null;
  transactionType: string | null;
  note: string | null;
  orderReference: string | null;
  taxableTotal: string;
  taxTotal: string;
  grandTotal: string;
  taxTotalLocal: string;
  grandTotalLocal: string;
  sellerSnapshot: PartyFields | null;
  buyerSnapshot: PartyFields | null;
  issuedAt: string | null;
  sendDeadlineAt: string | null;
}
export interface Problem {
  id: string;
  source: 'app' | 'zatca_tool' | 'pint_ae' | 'authority';
  ruleCode: string;
  level: 'error' | 'warning';
  field: string | null;
  message: string;
}
export interface Finding {
  source: string;
  code: string;
  level: 'error' | 'warning';
  field: string;
  message: string;
}
export interface TimelineEvent {
  at: string;
  kind: 'person' | 'sent' | 'good' | 'bad' | 'waiting';
  title: string;
  detail: string | null;
  person: string | null;
}
export interface Details {
  invoice: Invoice;
  lines: Line[];
  company: Company;
  branch: Branch;
  customer: Customer | null;
  original: Invoice | null;
  documents: {
    id: string;
    uuid: string;
    format: string;
    counter: string | null;
    hash: string | null;
    createdAt: string;
  }[];
  submissions: { id: string; documentId: string; tryNumber: number; result: SendResult; channel: string }[];
  problems: Problem[];
  creditNotes: Pick<Invoice, 'id' | 'number' | 'status' | 'grandTotal' | 'currency'>[];
  timeline: TimelineEvent[];
  nextTryAt: string | null;
}
export interface AttentionItem {
  id: string;
  number: string;
  customerName: string | null;
  problem: 'late' | 'rejected' | 'nearly_late' | 'silent';
  detail: string | null;
  sendDeadlineAt: string | null;
  tries: number;
}
