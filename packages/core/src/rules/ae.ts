import { EMIRATES, SELLER_REGISTRATION, UAE_ADDRESS_SCHEME, UAE_CREDIT_REASONS, uaeTin } from '../codes.js';
import { dec } from '../money.js';
import { groupTax } from '../tax.js';
import type { Party } from '../types.js';
import type { Problem, Rule } from './types.js';

const meta = {
  country: 'AE',
  level: 'error',
  checkedOn: '2026-12-28',
  validFrom: '2018-01-01',
  source: 'https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/',
  sourceVersion: 'pint-ae-1.0.5',
} as const;

const TAX_NUMBER = /^1\d{12}03$/;
export const isUaeTaxNumber = (value: string): boolean => TAX_NUMBER.test(value);

function address(party: Party | null | undefined, who: 'seller' | 'buyer'): Problem[] {
  if (!party) return [];
  const owner = who === 'seller' ? 'company' : 'customer';
  const problems: Problem[] = [];
  if (!party.street)
    problems.push({ field: `${who}.street`, message: `Add the street to the ${owner} address.` });
  if (!party.city) problems.push({ field: `${who}.city`, message: `Add the city to the ${owner} address.` });
  return problems;
}

export const uaeRules: Rule[] = [
  {
    ...meta,
    code: 'APP-AE-CONSUMER',
    title: 'Consumer invoices are not part of UAE e-invoicing for now',
    check: ({ buyerType }) =>
      buyerType === 'consumer'
        ? [
            {
              field: 'buyerType',
              message: 'UAE e-invoicing does not cover consumers. Choose a business customer.',
            },
          ]
        : [],
  },
  {
    ...meta,
    code: 'ibr-132-ae',
    title: 'Tax numbers have 15 digits, start with 1 and end with 03',
    check: ({ seller, buyer }) => [
      ...(isUaeTaxNumber(seller.taxNumber ?? '')
        ? []
        : [
            {
              field: 'seller.taxNumber',
              message: 'Enter the 15-digit company tax number. It starts with 1 and ends with 03.',
            },
          ]),
      ...(!buyer?.taxNumber || buyer.country !== 'AE' || isUaeTaxNumber(buyer.taxNumber)
        ? []
        : [
            {
              field: 'buyer.taxNumber',
              message: 'Correct the customer tax number. It has 15 digits, starts with 1 and ends with 03.',
            },
          ]),
    ],
  },
  {
    ...meta,
    code: 'ibr-143-ae',
    title: 'The seller address is complete',
    check: ({ seller }) => address(seller, 'seller'),
  },
  {
    ...meta,
    code: 'ibr-144-ae',
    title: 'The buyer address is complete',
    check: ({ buyer }) => address(buyer, 'buyer'),
  },
  {
    ...meta,
    code: 'ibr-128-ae',
    title: 'Every UAE address has an emirate code',
    check: ({ seller, buyer }) =>
      (
        [
          ['seller', seller],
          ['buyer', buyer],
        ] as const
      ).flatMap(([who, party]) =>
        !party || party.country !== 'AE' || (EMIRATES as readonly string[]).includes(party.regionCode ?? '')
          ? []
          : [
              {
                field: `${who}.regionCode`,
                message: `Choose the emirate for the ${who === 'seller' ? 'company' : 'customer'} address.`,
              },
            ],
      ),
  },
  {
    ...meta,
    code: 'ibr-173-ae',
    title: 'The seller has a licence or other registration, and says who issued it',
    check: ({ seller }) =>
      SELLER_REGISTRATION.AE.includes(seller.registrationScheme ?? '') &&
      seller.registrationNumber &&
      (seller.registrationScheme !== 'TL' || seller.registrationAuthority)
        ? []
        : [
            {
              field: 'seller.registrationNumber',
              message: 'Add the trade licence number and the authority that issued it in company settings.',
            },
          ],
  },
  {
    ...meta,
    code: 'ibr-148-ae',
    title: 'The seller tax ID is 10 digits and starts with 1',
    check: ({ seller }) =>
      /^1\d{9}$/.test(uaeTin(seller.taxNumber ?? ''))
        ? []
        : [
            {
              field: 'seller.taxNumber',
              message: 'The first 10 digits of the company tax number must start with 1.',
            },
          ],
  },
  {
    ...meta,
    code: 'APP-AE-ADDRESS',
    title: 'A UAE buyer has an electronic address',
    source: 'https://mof.gov.ae/wp-content/uploads/2026/10/UAE-Electronic-Invoicing-Guidelines_En.pdf',
    sourceVersion: 'mof-guidelines-2.1',
    check: ({ buyer, buyerType }) =>
      buyerType !== 'business' ||
      !buyer ||
      (buyer.electronicAddressScheme &&
        buyer.electronicAddress &&
        (buyer.electronicAddressScheme !== UAE_ADDRESS_SCHEME || /^1\d{9}$/.test(buyer.electronicAddress)))
        ? []
        : [
            {
              field: 'buyer.electronicAddress',
              message:
                'Add the customer electronic address: code 0235 and the first 10 digits of the tax number.',
            },
          ],
  },
  {
    ...meta,
    code: 'ibr-154-ae',
    title: 'The transaction type is exactly 8 digits of 0 or 1',
    check: ({ transactionType }) =>
      /^[01]{8}$/.test(transactionType ?? '')
        ? []
        : [{ field: 'transactionType', message: 'The transaction type must be exactly 8 digits of 0 or 1.' }],
  },
  {
    ...meta,
    code: 'ibr-190-ae',
    title: 'Standard-rated lines use exactly 5.00',
    check: ({ lines }) =>
      lines.flatMap((line, index) =>
        line.taxCategory !== 'S' || dec(line.taxRate).equals(5)
          ? []
          : [
              {
                field: `lines.${index}.taxRate`,
                message: `Line ${index + 1}: the standard rate must be 5.00.`,
              },
            ],
      ),
  },
  {
    ...meta,
    code: 'ibr-159-ae',
    title: 'An invoice in another currency has an exchange rate to AED',
    check: ({ currency, exchangeRate }) =>
      currency === 'AED'
        ? dec(exchangeRate).equals(1)
          ? []
          : [{ field: 'exchangeRate', message: 'An invoice in AED has the exchange rate 1.' }]
        : dec(exchangeRate).equals(1)
          ? [{ field: 'exchangeRate', message: `Enter how many AED one ${currency} is worth.` }]
          : [],
  },
  {
    ...meta,
    code: 'ibr-127-ae',
    title: 'An invoice with money to pay has a due date',
    check: ({ type, totals, dueDate }) =>
      type === 'invoice' && dec(totals.grandTotal).greaterThan(0) && !dueDate
        ? [{ field: 'dueDate', message: 'Add the date when payment is due.' }]
        : [],
  },
  {
    ...meta,
    code: 'ibr-191-ae',
    title: 'An invoice says how it is paid',
    check: ({ type, paymentMeansCode }) =>
      type === 'invoice' && !paymentMeansCode
        ? [{ field: 'paymentMeansCode', message: 'Choose how the customer pays.' }]
        : [],
  },
  {
    ...meta,
    code: 'ibr-192-ae',
    title: 'A bank transfer names the account',
    check: ({ type, paymentMeansCode, seller }) =>
      type === 'invoice' && paymentMeansCode === '30' && !seller.bankAccount
        ? [{ field: 'seller.bankAccount', message: 'Add your bank account (IBAN) in company settings.' }]
        : [],
  },
  {
    ...meta,
    code: 'ibr-125-ae',
    title: 'Every line has a description',
    check: ({ lines }) =>
      lines.flatMap((line, index) =>
        line.description?.trim()
          ? []
          : [{ field: `lines.${index}.description`, message: `Line ${index + 1}: add a description.` }],
      ),
  },
  {
    ...meta,
    code: 'ibr-184-ae',
    title: 'Goods have an HS code',
    check: ({ lines }) =>
      lines.flatMap((line, index) =>
        line.kind !== 'goods' || line.classificationCode
          ? []
          : [
              {
                field: `lines.${index}.classificationCode`,
                message: `Line ${index + 1}: add the HS code of the goods.`,
              },
            ],
      ),
  },
  {
    ...meta,
    code: 'ibr-185-ae',
    title: 'Services have a service accounting code',
    source: 'https://docs.peppol.eu/poac/ae/v1.0.4/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/',
    sourceVersion: 'pint-ae-1.0.4',
    validFrom: '2026-05-28',
    // Version 1.0.5 dropped this rule.
    validTo: '2026-12-02',
    check: ({ lines }) =>
      lines.flatMap((line, index) =>
        line.kind !== 'service' || line.classificationCode
          ? []
          : [
              {
                field: `lines.${index}.classificationCode`,
                message: `Line ${index + 1}: add the service accounting code (SAC).`,
              },
            ],
      ),
  },
  {
    ...meta,
    code: 'ibr-151-ae',
    title: 'A tax invoice has at least one taxable line',
    check: ({ lines }) => {
      const groups = groupTax(lines);
      return groups.length > 0 && groups.every((group) => group.category === 'E' || group.category === 'O')
        ? [
            {
              field: 'lines',
              message: 'Every line is exempt or out of scope. The UAE does not accept that on a tax invoice.',
            },
          ]
        : [];
    },
  },
  {
    ...meta,
    code: 'ibr-158-ae',
    title: 'A credit note has an official reason code',
    check: ({ type, creditReasonCode }) =>
      type !== 'credit_note' || (UAE_CREDIT_REASONS as readonly string[]).includes(creditReasonCode ?? '')
        ? []
        : [{ field: 'creditReasonCode', message: 'Choose the official reason for this credit note.' }],
  },
];
