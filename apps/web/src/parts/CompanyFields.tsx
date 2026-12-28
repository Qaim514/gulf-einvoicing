import { useState } from 'react';
import type { ApiError } from '../api';
import { SelectField, TextField } from './fields';
import { PartyFields } from './party-fields';

const COUNTRIES = [
  { code: 'SA', label: 'Saudi Arabia' },
  { code: 'AE', label: 'United Arab Emirates' },
] as const;

/** What a new company needs. The country decides which boxes there are. */
export function CompanyFields({ error, prefix = '' }: { error: ApiError | null; prefix?: string }) {
  const [country, setCountry] = useState('SA');
  return (
    <div className="grid">
      <SelectField
        name="country"
        label="Country"
        options={COUNTRIES}
        value={country}
        onChange={(event) => setCountry(event.target.value)}
      />
      <TextField
        name="legalName"
        label="Legal name"
        required
        error={error}
        errorName={`${prefix}legalName`}
      />
      <TextField
        name="taxNumber"
        label="Tax number"
        inputMode="numeric"
        required
        error={error}
        hint={
          country === 'SA' ? '15 digits, starts and ends with 3' : '15 digits, starts with 1, ends with 03'
        }
      />
      <PartyFields key={country} country={country} error={error} prefix={prefix} isSeller />
    </div>
  );
}
