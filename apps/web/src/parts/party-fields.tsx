import { EMIRATES, SAUDI_BUYER_REGISTRATION, SELLER_REGISTRATION } from '@gulf/core/browser';
import type { ApiError } from '../api';
import type { PartyFields as Values } from '../types';
import { SelectField, TextField } from './fields';

export const EMIRATE_NAMES: Record<string, string> = {
  AUH: 'Abu Dhabi',
  DXB: 'Dubai',
  SHJ: 'Sharjah',
  UAQ: 'Umm Al Quwain',
  FUJ: 'Fujairah',
  AJM: 'Ajman',
  RAK: 'Ras Al Khaimah',
};
const REGISTRATION_NAMES: Record<string, string> = {
  CRN: 'Commercial registration',
  MOM: 'MOMRAH licence',
  MLS: 'MHRSD licence',
  SAG: 'MISA licence',
  '700': '700 number',
  OTH: 'Other ID',
  TIN: 'Tax ID',
  NAT: 'National ID',
  GCC: 'GCC ID',
  IQA: 'Iqama number',
  PAS: 'Passport',
  TL: 'Trade licence',
  EID: 'Emirates ID',
  CD: 'Cabinet decision',
};
const options = (codes: readonly string[], names: Record<string, string>) =>
  codes.map((code) => ({ code, label: names[code] ?? code }));

interface Props {
  country: string;
  values?: Partial<Values>;
  error: ApiError | null;
  prefix?: string;
}
const textField =
  ({ values, error, prefix = '' }: Props) =>
  (name: keyof Values, label: string, more: { hint?: string; required?: boolean } = {}) => (
    <TextField
      key={name}
      name={name}
      label={label}
      defaultValue={values?.[name] ?? ''}
      error={error}
      errorName={prefix + name}
      {...more}
    />
  );

export function AddressFields({ isRequired, ...props }: Props & { isRequired?: boolean }) {
  const { country, values } = props;
  const text = textField(props);
  return (
    <>
      {text('street', 'Street', { required: isRequired })}
      {country === 'SA' && text('buildingNumber', 'Building number', { hint: '4 digits' })}
      {country === 'SA' && text('district', 'District')}
      {text('city', 'City', { required: isRequired })}
      {country === 'AE' && (
        <SelectField
          name="regionCode"
          label="Emirate"
          options={options(EMIRATES, EMIRATE_NAMES)}
          empty="Choose one"
          defaultValue={values?.regionCode ?? ''}
        />
      )}
      {country !== 'AE' && text('postalCode', 'Postal code', country === 'SA' ? { hint: '5 digits' } : {})}
    </>
  );
}

/** Registration and address, with the boxes that the country asks for. */
export function PartyFields({ isSeller, ...props }: Props & { isSeller?: boolean }) {
  const { country, values, error, prefix } = props;
  const text = textField(props);
  const schemes =
    country === 'AE' ? SELLER_REGISTRATION.AE : isSeller ? SELLER_REGISTRATION.SA : SAUDI_BUYER_REGISTRATION;
  return (
    <>
      {(country === 'SA' || country === 'AE') && (
        <SelectField
          name="registrationScheme"
          label="Registration type"
          options={options(schemes, REGISTRATION_NAMES)}
          empty="None"
          defaultValue={values?.registrationScheme ?? (isSeller ? schemes[0] : '')}
        />
      )}
      {text('registrationNumber', 'Registration number')}
      {country === 'AE' &&
        text('registrationAuthority', 'Issued by', { hint: 'For example Dubai Economy and Tourism' })}
      <AddressFields {...{ country, values, error, prefix }} isRequired={isSeller} />
    </>
  );
}
