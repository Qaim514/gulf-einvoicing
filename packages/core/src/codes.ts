import type { Country, TaxCategory } from './types.js';

export const EMIRATES = ['AUH', 'DXB', 'SHJ', 'UAQ', 'FUJ', 'AJM', 'RAK'] as const;

/** Address code for the UAE network: 0235 followed by the 10-digit tax ID. */
export const UAE_ADDRESS_SCHEME = '0235';
export const uaeTin = (taxNumber: string): string => taxNumber.slice(0, 10);

export const SELLER_REGISTRATION: Record<Country, readonly string[]> = {
  SA: ['CRN', 'MOM', 'MLS', 'SAG', 'OTH', '700'],
  AE: ['TL', 'EID', 'PAS', 'CD'],
};
export const SAUDI_BUYER_REGISTRATION = [
  'TIN',
  'CRN',
  'MOM',
  'MLS',
  '700',
  'SAG',
  'NAT',
  'GCC',
  'IQA',
  'PAS',
  'OTH',
] as const;

export const UAE_CREDIT_REASONS = [
  'DL8.61.1.A',
  'DL8.61.1.B',
  'DL8.61.1.C',
  'DL8.61.1.D',
  'DL8.61.1.E',
  'VD',
] as const;

export interface TaxReason {
  code: string;
  category: TaxCategory;
  text: string;
}

export const TAX_REASONS: Record<Country, TaxReason[]> = {
  SA: [
    {
      code: 'VATEX-SA-29',
      category: 'E',
      text: 'Financial services mentioned in Article 29 of the VAT Regulations',
    },
    {
      code: 'VATEX-SA-29-7',
      category: 'E',
      text: 'Life insurance services mentioned in Article 29 of the VAT Regulations',
    },
    {
      code: 'VATEX-SA-30',
      category: 'E',
      text: 'Real estate transactions mentioned in Article 30 of the VAT Regulations',
    },
    { code: 'VATEX-SA-32', category: 'Z', text: 'Export of goods' },
    { code: 'VATEX-SA-33', category: 'Z', text: 'Export of services' },
    { code: 'VATEX-SA-34-1', category: 'Z', text: 'The international transport of Goods' },
    { code: 'VATEX-SA-34-2', category: 'Z', text: 'International transport of passengers' },
    { code: 'VATEX-SA-35', category: 'Z', text: 'Medicines and medical equipment' },
    { code: 'VATEX-SA-36', category: 'Z', text: 'Qualifying metals' },
    { code: 'VATEX-SA-OOS', category: 'O', text: 'Not subject to VAT' },
  ],
  AE: [
    { code: 'DL8.46.1', category: 'E', text: 'Certain financial services' },
    { code: 'DL8.46.2', category: 'E', text: 'Supply of residential units (lease or sale)' },
    { code: 'DL8.46.3', category: 'E', text: 'Bare land' },
    { code: 'DL8.46.4', category: 'E', text: 'Local passenger transport' },
  ],
};

export const reasonText = (country: Country, code: string): string | undefined =>
  TAX_REASONS[country].find((reason) => reason.code === code)?.text;
