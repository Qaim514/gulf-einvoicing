import { EMIRATES, TAX_REASONS, UAE_ADDRESS_SCHEME, uaeTin } from './codes.js';
import { isSaudiTaxNumber, isUaeTaxNumber } from './rules/index.js';
import { addDays } from './time.js';
import { type InvoiceModel, LOCAL_CURRENCY, type Party } from './types.js';

export type FixTarget = 'invoice' | 'customer' | 'company';
export interface FixChange {
  field: string;
  label: string;
  from: string | null;
  to: string;
}
export interface Fix {
  target: FixTarget;
  /** Plain words: what the code means and what to do. */
  explanation: string;
  /** Empty when only a person can know the right value. */
  changes: FixChange[];
}

const PARTY_FIELDS = {
  taxNumber: 'Tax number',
  registrationScheme: 'Registration type',
  registrationNumber: 'Registration number',
  registrationAuthority: 'Issued by',
  street: 'Street',
  buildingNumber: 'Building number',
  district: 'District',
  city: 'City',
  regionCode: 'Emirate',
  postalCode: 'Postal code',
};
/**
 * The only fields that a suggestion may change. Prices, quantities, discounts, tax types,
 * currencies and bank accounts are not here, so no suggestion can ever change money.
 */
export const FIXABLE: Record<FixTarget, Record<string, string>> = {
  invoice: {
    supplyDate: 'Supply date',
    dueDate: 'Payment due',
    paymentMeansCode: 'Payment method',
    transactionType: 'Transaction type',
    creditReason: 'Reason',
    creditReasonCode: 'Reason code',
  },
  customer: {
    ...PARTY_FIELDS,
    electronicAddressScheme: 'Electronic address type',
    electronicAddress: 'Electronic address',
  },
  company: PARTY_FIELDS,
};
export const FIXABLE_LINE_FIELDS: Record<string, string> = {
  description: 'Description',
  classificationCode: 'HS code',
  taxReasonCode: 'Reason for no tax',
};

/** The label of a field, or null when a suggestion may not touch it. */
export function fixLabel(target: FixTarget, field: string): string | null {
  const line = target === 'invoice' ? /^lines\.(\d+)\.(\w+)$/.exec(field) : null;
  if (line) {
    const label = Object.hasOwn(FIXABLE_LINE_FIELDS, line[2]!) && FIXABLE_LINE_FIELDS[line[2]!];
    return label ? `Line ${Number(line[1]) + 1}, ${label.toLowerCase()}` : null;
  }
  return Object.hasOwn(FIXABLE[target], field) ? FIXABLE[target][field]! : null;
}

/** The value that a field has now. */
export function currentValue(invoice: InvoiceModel, target: FixTarget, field: string): string | null {
  const line = /^lines\.(\d+)\.(\w+)$/.exec(field);
  const from: unknown = line
    ? invoice.lines[Number(line[1])]
    : target === 'invoice'
      ? invoice
      : target === 'customer'
        ? invoice.buyer
        : invoice.seller;
  const value = (from as Record<string, unknown> | null | undefined)?.[line ? line[2]! : field];
  return typeof value === 'string' && value !== '' ? value : null;
}

const ARABIC_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/g;
/** Turns Arabic digits into 0 to 9 and removes everything that is not a digit. */
const digits = (value: string | null | undefined): string =>
  (value ?? '').replace(ARABIC_DIGITS, (digit) => String(digit.charCodeAt(0) & 15)).replace(/\D/g, '');
const lettersAndDigits = (value: string | null | undefined): string =>
  (value ?? '')
    .replace(ARABIC_DIGITS, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/[^A-Za-z0-9]/g, '');

const CITY_TO_EMIRATE: Record<string, (typeof EMIRATES)[number]> = {
  'abu dhabi': 'AUH',
  'al ain': 'AUH',
  أبوظبي: 'AUH',
  'أبو ظبي': 'AUH',
  العين: 'AUH',
  dubai: 'DXB',
  دبي: 'DXB',
  sharjah: 'SHJ',
  الشارقة: 'SHJ',
  'khor fakkan': 'SHJ',
  ajman: 'AJM',
  عجمان: 'AJM',
  'umm al quwain': 'UAQ',
  'أم القيوين': 'UAQ',
  fujairah: 'FUJ',
  الفجيرة: 'FUJ',
  'ras al khaimah': 'RAK',
  'رأس الخيمة': 'RAK',
};

interface Proposal {
  field: string;
  to: string | null | undefined;
}
/** Keeps only real, allowed changes. */
const fix = (
  invoice: InvoiceModel,
  target: FixTarget,
  explanation: string,
  proposals: Proposal[] = [],
): Fix => ({
  target,
  explanation,
  changes: proposals.flatMap(({ field, to }) => {
    const label = fixLabel(target, field);
    const from = currentValue(invoice, target, field);
    return label && to && to !== from ? [{ field, label, from, to }] : [];
  }),
});

type Who = 'seller' | 'buyer';
const targetOf = (who: Who): FixTarget => (who === 'seller' ? 'company' : 'customer');
const nameOf = (who: Who): string => (who === 'seller' ? 'your company' : 'the customer');

function taxNumber(invoice: InvoiceModel, who: Who): Fix {
  const party = invoice[who];
  const isSaudi = (party?.country ?? invoice.country) === 'SA';
  const cleaned = digits(party?.taxNumber);
  const isValid = isSaudi ? isSaudiTaxNumber(cleaned) : isUaeTaxNumber(cleaned);
  const shape = isSaudi ? 'starts and ends with 3' : 'starts with 1 and ends with 03';
  return fix(
    invoice,
    targetOf(who),
    `The tax number of ${nameOf(who)} is not in the official shape. It has exactly 15 digits, ${shape}, and uses no spaces or Arabic digits. ${
      isValid ? 'Cleaning it gives a valid number.' : 'Look it up on the tax certificate and type it again.'
    }`,
    isValid ? [{ field: 'taxNumber', to: cleaned }] : [],
  );
}

function digitField(
  invoice: InvoiceModel,
  who: Who,
  field: 'postalCode' | 'buildingNumber',
  length: number,
): Fix {
  const cleaned = digits(invoice[who]?.[field]);
  const label = field === 'postalCode' ? 'postal code' : 'building number';
  const isValid = cleaned.length === length;
  return fix(
    invoice,
    targetOf(who),
    `The ${label} of ${nameOf(who)} must have exactly ${length} digits. ${
      isValid
        ? 'Cleaning it gives a valid value.'
        : 'You can find it in the national address on splonline.com.sa.'
    }`,
    isValid ? [{ field, to: cleaned }] : [],
  );
}

const emirateOf = (party: Party | null | undefined): string | undefined =>
  CITY_TO_EMIRATE[party?.city?.trim().toLowerCase() ?? ''];

type Finding = { code: string; field: string; message: string };
type Helper = (invoice: InvoiceModel, finding: Finding) => Fix;

const isAboutBuyer = (field: string): boolean => /buyer|Customer/.test(field);
const again =
  'The amounts and details can stay as they are. Send the invoice again: it gets a new file with a new signature, and it keeps its number.';

/** What each official code means, and what usually solves it. */
export const FIX_LIBRARY: Record<string, Helper> = {
  // Saudi Arabia
  'BR-KSA-40': (invoice) => taxNumber(invoice, 'seller'),
  'BR-KSA-44': (invoice) => taxNumber(invoice, 'buyer'),
  'BR-KSA-37': (invoice) => digitField(invoice, 'seller', 'buildingNumber', 4),
  'BR-KSA-66': (invoice) => digitField(invoice, 'seller', 'postalCode', 5),
  'BR-KSA-67': (invoice) => digitField(invoice, 'buyer', 'postalCode', 5),
  'BR-KSA-08': (invoice) =>
    fix(
      invoice,
      'company',
      'ZATCA needs one registration number of your company, with letters and digits only, and its type. Most companies use the commercial registration (CRN). A branch uses its own.',
      [{ field: 'registrationNumber', to: lettersAndDigits(invoice.seller.registrationNumber) }],
    ),
  'BR-KSA-09': (invoice) =>
    fix(
      invoice,
      'company',
      'Your company address is not complete. ZATCA needs the street, building number, district, city and postal code. All of them are in your national address on splonline.com.sa.',
    ),
  'BR-KSA-63': (invoice) =>
    fix(
      invoice,
      'customer',
      'The customer address is not complete. For a Saudi business, ZATCA needs the street, building number, district, city and postal code. Ask the customer for the national address. Guessing it would put wrong facts on a tax invoice.',
    ),
  'BR-KSA-81': (invoice) =>
    fix(
      invoice,
      'customer',
      'This business customer has no tax number, so ZATCA wants another ID, with letters and digits only, and its type. A company has a commercial registration (CRN). A person has a national ID or an Iqama number.',
      [
        {
          field: 'registrationNumber',
          to: lettersAndDigits(invoice.buyer?.registrationNumber),
        },
      ],
    ),
  'BR-KSA-15': (invoice) =>
    fix(
      invoice,
      'invoice',
      'A business invoice says on which day you delivered the goods or the service. The suggestion uses the issue date. Change it by hand if you delivered on another day.',
      [{ field: 'supplyDate', to: invoice.issueDate }],
    ),
  'BR-CUSTOM-VALIDATION-01': (invoice) =>
    fix(
      invoice,
      'customer',
      'The customer has the same tax number as your company, so you would invoice yourself. Choose another customer, or correct the tax number of this one.',
    ),
  'invalid-invoice-hash': (invoice) =>
    fix(invoice, 'invoice', `The file changed after it was signed, so ZATCA does not trust it. ${again}`),
  'invalid-signature': (invoice) =>
    fix(
      invoice,
      'invoice',
      `The digital stamp does not fit the file or its certificate. Check in the company settings that the certificate is still valid. ${again}`,
    ),

  // UAE
  'ibr-132-ae': (invoice, { field }) =>
    taxNumber(
      invoice,
      isAboutBuyer(field) || isUaeTaxNumber(invoice.seller.taxNumber ?? '') ? 'buyer' : 'seller',
    ),
  'ibr-148-ae': (invoice) => taxNumber(invoice, 'seller'),
  'ibr-128-ae': (invoice, { field }) => {
    const isKnown = (party: Party | null | undefined) =>
      (EMIRATES as readonly string[]).includes(party?.regionCode ?? '');
    const who: Who = isAboutBuyer(field) || isKnown(invoice.seller) ? 'buyer' : 'seller';
    const emirate = emirateOf(invoice[who]);
    return fix(
      invoice,
      targetOf(who),
      `The address of ${nameOf(who)} needs the code of its emirate. ${
        emirate ? 'The suggestion comes from the city.' : 'Choose the emirate from the list.'
      }`,
      [{ field: 'regionCode', to: emirate }],
    );
  },
  'ibr-143-ae': (invoice) =>
    fix(
      invoice,
      'company',
      'Your company address needs a street and a city. Add them in the company settings.',
    ),
  'ibr-144-ae': (invoice) =>
    fix(invoice, 'customer', 'The customer address needs a street and a city. Ask the customer for them.'),
  'ibr-173-ae': (invoice) =>
    fix(
      invoice,
      'company',
      'The UAE wants the trade licence number of your company and the authority that issued it, for example Dubai Economy and Tourism. Both are printed on the licence.',
    ),
  'APP-AE-ADDRESS': (invoice) => {
    const isKnown = isUaeTaxNumber(invoice.buyer?.taxNumber ?? '');
    return fix(
      invoice,
      'customer',
      `The provider finds the customer by an electronic address. For a UAE business it is the code 0235 and the first 10 digits of the tax number. ${
        isKnown ? 'The suggestion comes from the tax number.' : 'Add the tax number of the customer first.'
      }`,
      isKnown
        ? [
            { field: 'electronicAddressScheme', to: UAE_ADDRESS_SCHEME },
            { field: 'electronicAddress', to: uaeTin(invoice.buyer!.taxNumber!) },
          ]
        : [],
    );
  },
  'ibr-154-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      'The transaction type is a row of 8 digits, one for each special kind of sale, such as an export or a free zone. An ordinary sale has eight zeros. Use another value only if one of these special kinds fits.',
      [{ field: 'transactionType', to: '00000000' }],
    ),
  'ibr-127-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      'An invoice with money to pay says when it is due. The suggestion is 30 days after the issue date. Use the date from your agreement if it is different.',
      [{ field: 'dueDate', to: addDays(invoice.issueDate, 30) }],
    ),
  'ibr-191-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      `The invoice must say how the customer pays. ${
        invoice.seller.bankAccount
          ? 'Your company has a bank account, so the suggestion is a bank transfer.'
          : 'Choose cash, bank transfer or bank card.'
      }`,
      [{ field: 'paymentMeansCode', to: invoice.seller.bankAccount ? '30' : null }],
    ),
  'ibr-192-ae': (invoice) =>
    fix(
      invoice,
      'company',
      'The customer pays by bank transfer, but your company has no bank account on file. Add the IBAN in the company settings, and copy it from a bank letter. This helper never fills in a bank account.',
    ),
  'ibr-125-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      'Every line needs a description next to its name. The suggestion repeats the name. A longer text helps your customer more.',
      invoice.lines.flatMap((line, index) =>
        line.description?.trim() ? [] : [{ field: `lines.${index}.description`, to: line.name }],
      ),
    ),
  'ibr-184-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      'Goods need an HS code, the customs number for that kind of product. Look it up in the UAE customs tariff or ask your supplier. A wrong code is worse than an empty one, so this helper does not guess it.',
    ),
  'ibr-185-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      'Until 2 December 2026 the UAE asked for a service accounting code (SAC) on every service line. Version 1.0.5 of the rules dropped this, so newer invoices do not need it.',
    ),
  'ibr-158-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      'A credit note needs one of the official reasons, for example goods that came back or a price that was wrong. Only you know which one is true.',
    ),
  'ibr-159-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      `This invoice is not in ${LOCAL_CURRENCY.AE}, so it needs the exchange rate of the Central Bank for the day of supply. The rate changes the amounts in AED, so you must type it yourself.`,
    ),
  'ibr-190-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      'A standard line in the UAE uses 5%. Check the tax type of the line and save the invoice again. This helper never changes a rate or an amount.',
    ),
  'ibr-151-ae': (invoice) =>
    fix(
      invoice,
      'invoice',
      'Every line is exempt or out of scope, and the UAE does not take that as a tax invoice. Check the tax type of each line. It changes the tax, so you must choose it yourself.',
    ),
  'APP-AE-CONSUMER': (invoice) =>
    fix(
      invoice,
      'invoice',
      'The UAE does not ask for e-invoices to consumers for now. Choose a business customer, or give the consumer a normal invoice outside this app.',
    ),

  // Both countries
  'APP-TAX-REASON': (invoice) => {
    const reasons = TAX_REASONS[invoice.country];
    return fix(
      invoice,
      'invoice',
      'A line without tax must say why, with an official code. If only one code exists for the tax type, it is filled in for you. Otherwise choose the one that is true.',
      invoice.lines.flatMap((line, index) => {
        const allowed = reasons.filter((reason) => reason.category === line.taxCategory);
        const isValid = allowed.some((reason) => reason.code === line.taxReasonCode);
        return line.taxCategory !== 'S' && allowed.length === 1 && !isValid
          ? [{ field: `lines.${index}.taxReasonCode`, to: allowed[0]!.code }]
          : [];
      }),
    );
  },
  'APP-BUYER': (invoice) =>
    fix(invoice, 'invoice', 'A business invoice names its customer. Open the invoice and choose one.'),
  'APP-LINES': (invoice) =>
    fix(
      invoice,
      'invoice',
      'The invoice needs at least one line, and a discount cannot be larger than its line. Open the invoice and correct the lines.',
    ),
  'APP-CREDIT': (invoice) =>
    fix(
      invoice,
      'invoice',
      'A credit note points to the invoice it corrects and says why. Write the reason.',
    ),
  'APP-TOTALS': (invoice) =>
    fix(
      invoice,
      'invoice',
      'The saved total does not fit the lines. Open the invoice and save it again, and the app works out every amount from the lines. This helper never changes an amount.',
    ),
  'APP-RATE': (invoice) =>
    fix(
      invoice,
      'invoice',
      'The tax rate of a line does not belong to its supply date. Check the supply date and save the invoice again. This helper never changes a rate or an amount.',
    ),
  'TEST-REJECT': (invoice) =>
    fix(
      invoice,
      'invoice',
      'The test provider was told to reject everything, so nothing is wrong with the invoice. Set the test provider back to "Accept", then send the invoice again.',
    ),
};

/** The library's answer for a code, or null when the library does not know it. */
export const suggestFix = (invoice: InvoiceModel, finding: Finding): Fix | null =>
  Object.hasOwn(FIX_LIBRARY, finding.code) ? FIX_LIBRARY[finding.code]!(invoice, finding) : null;
