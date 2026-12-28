import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { api, type ApiError } from '../api';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { PartyFields } from '../parts/party-fields';

const COUNTRIES = [
  { code: 'SA', label: 'Saudi Arabia' },
  { code: 'AE', label: 'United Arab Emirates' },
] as const;

export function RegisterPage() {
  const queries = useQueryClient();
  const [country, setCountry] = useState('SA');
  const register = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: ({ fullName, email, password, ...company }) =>
      api.post('/auth/register', { fullName, email, password, company }),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['me'] }),
  });
  const error = register.error;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    register.mutate(readForm(event.currentTarget));
  };
  return (
    <div className="entrance">
      <form className="paper large" onSubmit={submit}>
        <h1>Open an account</h1>
        <p>
          Use an invented company. Already have an account? <Link to="/">Log in</Link>
        </p>
        <FormError error={error} />
        <fieldset>
          <legend>You</legend>
          <div className="grid">
            <TextField name="fullName" label="Your name" autoComplete="name" required error={error} />
            <TextField
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
              required
              error={error}
            />
            <TextField
              name="password"
              label="Password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              hint="At least 10 characters"
              error={error}
            />
          </div>
        </fieldset>
        <fieldset>
          <legend>Your company</legend>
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
              errorName="company.legalName"
            />
            <TextField
              name="taxNumber"
              label="Tax number"
              inputMode="numeric"
              required
              error={error}
              hint={
                country === 'SA'
                  ? '15 digits, starts and ends with 3'
                  : '15 digits, starts with 1, ends with 03'
              }
            />
            <PartyFields key={country} country={country} error={error} prefix="company." isSeller />
          </div>
        </fieldset>
        <button className="primary" disabled={register.isPending}>
          Open account
        </button>
      </form>
    </div>
  );
}
