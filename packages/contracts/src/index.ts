import type { Party } from '@gulf/core/browser';
import { z } from 'zod';

/** An empty text box means "no value". */
const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const text = (max = 200) => z.string().trim().min(1, 'Fill in this field').max(max);
const date = z.iso.date('Use a date like 2026-12-28');
const optionalDate = z
  .union([date, z.literal('')])
  .nullish()
  .transform((value) => value || null);
const optionalId = z
  .union([z.uuid(), z.literal('')])
  .nullish()
  .transform((value) => value || null);
const decimal = (places: number, message: string) =>
  z
    .union([z.string(), z.number()])
    .transform((value) => String(value).trim())
    .refine((value) => new RegExp(`^\\d{1,12}(\\.\\d{1,${places}})?$`).test(value), {
      error: message,
      abort: true,
    });

export const roles = ['owner', 'accountant', 'viewer'] as const;
export type Role = (typeof roles)[number];
const password = z.string().min(10, 'Use at least 10 characters').max(200);
const email = z.email('Enter a valid email address').transform((value) => value.toLowerCase());
const optionalEmail = z
  .union([email, z.literal('')])
  .nullish()
  .transform((value) => value || null);

export const addressFields = {
  street: optionalText(),
  buildingNumber: optionalText(20),
  district: optionalText(),
  city: optionalText(),
  regionCode: optionalText(10),
  postalCode: optionalText(20),
};
const registrationFields = {
  registrationScheme: optionalText(10),
  registrationNumber: optionalText(50),
  registrationAuthority: optionalText(),
};

export const companyInput = z.object({
  legalName: text(),
  legalNameAr: optionalText(),
  taxNumber: text(20),
  ...registrationFields,
  bankAccount: optionalText(50),
  ...addressFields,
  street: text(),
  city: text(),
});
export type CompanyInput = z.input<typeof companyInput>;

export const registerInput = z.object({
  company: companyInput.extend({ country: z.enum(['SA', 'AE']) }),
  fullName: text(),
  email,
  password,
});
export type RegisterInput = z.input<typeof registerInput>;
export const newCompanyInput = registerInput.shape.company;

/** Empty address fields mean: the address of the company. */
export const branchInput = z.object({
  name: text(60),
  registrationNumber: optionalText(50),
  ...addressFields,
});
export const newBranchInput = branchInput.extend({
  /** Every invoice number of the branch starts with this, so it can never change. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,6}$/, 'Use 2 to 6 letters or digits, for example JED'),
});
export type BranchInput = z.input<typeof newBranchInput>;
export const loginInput = z.object({ email, password: z.string().min(1).max(200) });
/** A person who already has an account keeps their own password. */
export const userInput = z.object({
  fullName: text(),
  email,
  password,
  role: z.enum(roles),
  /** Leave this empty to show every branch. */
  branchId: optionalId,
});
export type UserInput = z.input<typeof userInput>;
export const userChange = z.object({
  role: z.enum(roles).optional(),
  branchId: optionalId.optional(),
  disabled: z.boolean().optional(),
});

export const customerInput = z.object({
  type: z.enum(['business', 'consumer']),
  legalName: text(),
  taxNumber: optionalText(20),
  ...registrationFields,
  electronicAddressScheme: optionalText(10),
  electronicAddress: optionalText(100),
  email: optionalEmail,
  ...addressFields,
  country: z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country code'),
});
export type CustomerInput = z.input<typeof customerInput>;

/** Official unit codes (UN/ECE Recommendation 20). The UAE rule file refuses others, such as PCE. */
export const UNITS = [
  { code: 'H87', label: 'Piece' },
  { code: 'HUR', label: 'Hour' },
  { code: 'DAY', label: 'Day' },
  { code: 'MON', label: 'Month' },
  { code: 'KGM', label: 'Kilogram' },
  { code: 'LTR', label: 'Litre' },
  { code: 'MTR', label: 'Metre' },
] as const;
const unitCode = z
  .string()
  .refine(
    (value) => UNITS.some((unit) => unit.code === value),
    `Use one of these unit codes: ${UNITS.map((unit) => `${unit.code} (${unit.label.toLowerCase()})`).join(', ')}`,
  );

export const taxCategories = ['S', 'Z', 'E', 'O'] as const;
export const productInput = z.object({
  kind: z.enum(['goods', 'service']),
  name: text(),
  description: optionalText(1000),
  unitCode,
  unitPrice: decimal(6, 'Enter a price with at most 6 decimals'),
  taxCategory: z.enum(taxCategories),
  taxReasonCode: optionalText(50),
  classificationCode: optionalText(20),
});
export type ProductInput = z.input<typeof productInput>;

/** A draft can be half finished, so most fields may be empty. The rules find what is missing. */
export const lineInput = z.object({
  productId: optionalId,
  kind: z.enum(['goods', 'service']).default('service'),
  name: z.string().trim().max(200).default(''),
  description: optionalText(1000),
  unitCode: unitCode.default('H87'),
  classificationCode: optionalText(20),
  quantity: decimal(6, 'Enter a quantity with at most 6 decimals').refine(
    (value) => Number(value) > 0,
    'The quantity must be above zero',
  ),
  unitPrice: decimal(6, 'Enter a price with at most 6 decimals'),
  discountAmount: decimal(2, 'Enter a discount with at most 2 decimals').default('0'),
  taxCategory: z.enum(taxCategories).default('S'),
  taxReasonCode: optionalText(50),
});
export type LineFields = z.input<typeof lineInput>;

export const invoiceInput = z.object({
  /** Leave this out for the main branch. */
  branchId: optionalId,
  customerId: optionalId,
  buyerType: z.enum(['business', 'consumer']).default('business'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'Use a three-letter currency code')
    .optional(),
  exchangeRate: decimal(6, 'Enter a rate with at most 6 decimals')
    .refine((value) => Number(value) > 0, 'The rate must be above zero')
    .default('1'),
  supplyDate: optionalDate,
  dueDate: optionalDate,
  paymentMeansCode: optionalText(5),
  transactionType: optionalText(8),
  note: optionalText(1000),
  /** The number of the customer's purchase order. */
  orderReference: optionalText(50),
  lines: z.array(lineInput).max(500).default([]),
});
export type InvoiceInput = z.input<typeof invoiceInput>;
export type InvoiceFields = z.output<typeof invoiceInput>;

export const creditNoteInput = z.object({
  reason: text(1000),
  reasonCode: optionalText(20),
  /** Leave this out to credit the whole invoice. */
  lines: z
    .array(
      z.object({
        position: z.number().int().positive(),
        quantity: decimal(6, 'Enter a quantity with at most 6 decimals'),
      }),
    )
    .min(1)
    .optional(),
});
export type CreditNoteInput = z.input<typeof creditNoteInput>;

export const invoiceStatuses = ['draft', 'issued', 'accepted', 'rejected'] as const;
export const invoiceQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(invoiceStatuses).optional(),
  branchId: z.uuid().optional(),
  type: z.enum(['invoice', 'credit_note']).optional(),
  from: date.optional(),
  to: date.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const days = { from: date, to: date };
const MOST_DAYS = 366;
const inOrder = ({ from, to }: { from: string; to: string }, context: z.RefinementCtx): void => {
  const refuse = (message: string) => context.addIssue({ code: 'custom', path: ['to'], message });
  if (to < from) refuse('The last day is before the first day');
  else if (Date.parse(to) - Date.parse(from) >= MOST_DAYS * 86_400_000)
    refuse(`Choose at most ${MOST_DAYS} days`);
};
/** Compares the invoices that were issued in these days with the other side. */
export const reconciliationInput = z.object(days).superRefine(inOrder);
/** Checks old invoices with the rules that apply on another day. */
export const replayInput = z.object({ ...days, ruleDate: date }).superRefine(inOrder);
export const issueManyInput = z.object({
  ids: z.array(z.uuid()).min(1, 'Choose at least one invoice').max(200, 'Choose at most 200 invoices'),
});

export const supplierInput = z.object({
  legalName: text(),
  taxNumber: optionalText(20),
  bankAccount: optionalText(50),
  email: optionalEmail,
});
export type SupplierInput = z.input<typeof supplierInput>;
export const purchaseOrderInput = z.object({
  supplierId: z.uuid('Choose a supplier'),
  number: text(50),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'Use a three-letter currency code')
    .optional(),
  orderDate: optionalDate,
  lines: z
    .array(
      z.object({
        name: text(),
        quantity: decimal(6, 'Enter a quantity with at most 6 decimals').refine(
          (value) => Number(value) > 0,
          'The quantity must be above zero',
        ),
        unitPrice: decimal(6, 'Enter a price with at most 6 decimals'),
      }),
    )
    .min(1, 'Add at least one line')
    .max(200),
});
export type PurchaseOrderInput = z.input<typeof purchaseOrderInput>;
export const receivedQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['waiting', 'approved', 'refused']).optional(),
});
export const orderChoice = z.object({ orderId: optionalId });
/** A reason is needed to refuse an invoice, or to approve one that is different from its order. */
export const decisionInput = z.object({ note: optionalText(500) });
export const signalDecision = z.object({ isFine: z.boolean(), note: text(500) });

export const apiKeyInput = z.object({
  name: text(60),
  /** A key can never be an owner, so it cannot make other keys or let people in. */
  role: z.enum(['accountant', 'viewer']).default('accountant'),
  branchId: optionalId,
});
export type ApiKeyInput = z.input<typeof apiKeyInput>;
export const webhookEvents = [
  'invoice.issued',
  'invoice.accepted',
  'invoice.rejected',
  'received_invoice.arrived',
] as const;
export type WebhookEvent = (typeof webhookEvents)[number];
export const webhookInput = z.object({
  url: z
    .url({ protocol: /^https?$/, error: 'Enter a full address, for example https://example.com/hook' })
    .max(500),
  events: z.array(z.enum(webhookEvents)).min(1, 'Choose at least one event'),
});
export type WebhookInput = z.input<typeof webhookInput>;

const linkFields = {
  branchId: optionalId,
  address: text(300),
  paymentMeansCode: z.enum(['10', '30', '48']),
  importFrom: date,
};
export const linkInput = z.discriminatedUnion('system', [
  z.object({ system: z.literal('odoo'), ...linkFields, databaseName: optionalText(100), apiKey: text(300) }),
  z.object({ system: z.literal('shopify'), ...linkFields, clientId: text(300), clientSecret: text(300) }),
]);
export type LinkInput = z.input<typeof linkInput>;

export const shopDeviceInput = z.object({ name: text(60), branchId: optionalId });
/** What a shop computer sends to connect: the code, its public key, and proof that it has the private one. */
export const pairInput = z.object({
  code: z
    .string()
    .transform((value) => value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .pipe(z.string().length(10, 'The code has 10 letters and digits')),
  /** The uncompressed point of 65 bytes, in base64. */
  publicKey: z.base64().length(88),
  proof: z.base64().max(120),
});
export const shopSalesInput = z.object({ files: z.array(z.string().max(200_000)).max(20) });
/** What a shop computer needs to sell without a server. */
export interface ShopState {
  company: string;
  name: string;
  numberPrefix: string;
  seller: Party;
  products: ShopProduct[];
  /** The counter that the server expects next. */
  nextCounter: number;
  isStopped: boolean;
  /** Why the server did not take the newest invoice in. */
  problem: string | null;
  /** The server's clock, to compare with the one of the shop computer. */
  now: string;
}
export interface ShopProduct {
  id: string;
  kind: 'goods' | 'service';
  name: string;
  unitCode: string;
  unitPrice: string;
  taxCategory: 'S' | 'Z' | 'E' | 'O';
  taxReasonCode: string | null;
}
/** The certificate without the private key. The bytes are in base64. */
export interface ShopCertificate {
  body: string;
  digest: string;
  issuer: string;
  serialNumber: string;
  publicKey: string;
  signature: string;
}
export interface Paired {
  token: string;
  certificate: ShopCertificate;
  state: ShopState;
}

export const PAYMENT_MEANS = [
  { code: '10', label: 'Cash' },
  { code: '30', label: 'Bank transfer' },
  { code: '48', label: 'Bank card' },
] as const;
/** ZATCA shows a one-time password in its portal. The developer sandbox takes any 6 digits. */
export const sandboxUnitInput = z.object({
  name: text(64),
  branchId: optionalId,
  otp: z.string().regex(/^\d{6}$/, 'The one-time password has 6 digits'),
});
export const pageQuery = z.object({ page: z.coerce.number().int().min(1).default(1) });
