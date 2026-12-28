import { SAUDI_BUYER_REGISTRATION, SELLER_REGISTRATION } from '../codes.js';
import type { Party } from '../types.js';
import type { Problem, Rule } from './types.js';

const meta = {
  country: 'SA',
  level: 'error',
  checkedOn: '2026-12-28',
  validFrom: '2018-01-01',
  source:
    'https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf',
  sourceVersion: 'zatca-1.2',
} as const;

const TAX_NUMBER = /^3\d{13}3$/;
export const isSaudiTaxNumber = (value: string): boolean => TAX_NUMBER.test(value);

function missing(
  party: Party | null | undefined,
  who: 'seller' | 'buyer',
  fields: [keyof Party, string][],
): Problem[] {
  return fields.flatMap(([field, label]) =>
    party?.[field]
      ? []
      : [
          {
            field: `${who}.${field}`,
            message: `Add the ${label} to the ${who === 'seller' ? 'company' : 'customer'} address.`,
          },
        ],
  );
}

export const saudiRules: Rule[] = [
  {
    ...meta,
    code: 'BR-KSA-40',
    title: 'The seller tax number has 15 digits and starts and ends with 3',
    check: ({ seller }) =>
      isSaudiTaxNumber(seller.taxNumber ?? '')
        ? []
        : [
            {
              field: 'seller.taxNumber',
              message: 'Enter the 15-digit company tax number. It starts and ends with 3.',
            },
          ],
  },
  {
    ...meta,
    code: 'BR-KSA-08',
    title: 'The seller has one registration number of a known type',
    check: ({ seller }) =>
      SELLER_REGISTRATION.SA.includes(seller.registrationScheme ?? '') &&
      /^[A-Za-z0-9]+$/.test(seller.registrationNumber ?? '')
        ? []
        : [
            {
              field: 'seller.registrationNumber',
              message:
                'Add the company registration number and its type in company settings, for example CRN.',
            },
          ],
  },
  {
    ...meta,
    code: 'BR-KSA-09',
    title: 'The seller address is complete',
    check: ({ seller }) =>
      missing(seller, 'seller', [
        ['street', 'street'],
        ['buildingNumber', 'building number'],
        ['district', 'district'],
        ['city', 'city'],
        ['postalCode', 'postal code'],
      ]),
  },
  {
    ...meta,
    code: 'BR-KSA-37',
    title: 'The seller building number has 4 digits',
    check: ({ seller }) =>
      !seller.buildingNumber || /^\d{4}$/.test(seller.buildingNumber)
        ? []
        : [{ field: 'seller.buildingNumber', message: 'The company building number must have 4 digits.' }],
  },
  {
    ...meta,
    code: 'BR-KSA-66',
    title: 'The seller postal code has 5 digits',
    check: ({ seller }) =>
      !seller.postalCode || /^\d{5}$/.test(seller.postalCode)
        ? []
        : [{ field: 'seller.postalCode', message: 'The company postal code must have 5 digits.' }],
  },
  {
    ...meta,
    code: 'BR-KSA-44',
    title: 'A Saudi buyer tax number has 15 digits and starts and ends with 3',
    check: ({ buyer }) =>
      !buyer?.taxNumber || buyer.country !== 'SA' || isSaudiTaxNumber(buyer.taxNumber)
        ? []
        : [
            {
              field: 'buyer.taxNumber',
              message: 'Correct the customer tax number. It has 15 digits and starts and ends with 3.',
            },
          ],
  },
  {
    ...meta,
    code: 'BR-CUSTOM-VALIDATION-01',
    title: 'The buyer is not the seller',
    check: ({ seller, buyer }) =>
      buyer?.taxNumber && buyer.taxNumber === seller.taxNumber
        ? [
            {
              field: 'buyer.taxNumber',
              message: 'The customer has the same tax number as your company. Choose another customer.',
            },
          ]
        : [],
  },
  {
    ...meta,
    code: 'BR-KSA-81',
    title: 'A business buyer without a tax number has another ID',
    check: ({ buyer, buyerType }) =>
      buyerType !== 'business' ||
      !buyer ||
      buyer.taxNumber ||
      ((SAUDI_BUYER_REGISTRATION as readonly string[]).includes(buyer.registrationScheme ?? '') &&
        /^[A-Za-z0-9]+$/.test(buyer.registrationNumber ?? ''))
        ? []
        : [
            {
              field: 'buyer.registrationNumber',
              message: 'Add a tax number or another ID for this customer, for example CRN.',
            },
          ],
  },
  {
    ...meta,
    code: 'BR-KSA-63',
    title: 'A Saudi business buyer has a complete address',
    check: ({ buyer, buyerType }) =>
      buyerType !== 'business' || !buyer
        ? []
        : missing(
            buyer,
            'buyer',
            buyer.country === 'SA'
              ? [
                  ['street', 'street'],
                  ['buildingNumber', 'building number'],
                  ['district', 'district'],
                  ['city', 'city'],
                  ['postalCode', 'postal code'],
                ]
              : [
                  ['street', 'street'],
                  ['city', 'city'],
                ],
          ),
  },
  {
    ...meta,
    code: 'BR-KSA-67',
    title: 'A Saudi buyer postal code has 5 digits',
    check: ({ buyer, buyerType }) =>
      buyerType !== 'business' ||
      buyer?.country !== 'SA' ||
      !buyer.postalCode ||
      /^\d{5}$/.test(buyer.postalCode)
        ? []
        : [{ field: 'buyer.postalCode', message: 'The customer postal code must have 5 digits.' }],
  },
  {
    ...meta,
    code: 'BR-KSA-15',
    title: 'A business invoice has a supply date',
    check: ({ buyerType, type, supplyDate }) =>
      buyerType === 'business' && type === 'invoice' && !supplyDate
        ? [{ field: 'supplyDate', message: 'Add the date you delivered the goods or service.' }]
        : [],
  },
];
