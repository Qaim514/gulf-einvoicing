import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type ApiError } from '../api';
import { FormError, readForm, TextField } from '../parts/fields';

export function LoginPage() {
  const queries = useQueryClient();
  const login = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: (values) => api.post('/auth/login', values),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['me'] }),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    login.mutate(readForm(event.currentTarget));
  };
  return (
    <div className="entrance">
      <form className="paper" onSubmit={submit}>
        <h1>Gulf e-invoicing</h1>
        <p>Make, check and send tax invoices for Saudi Arabia and the UAE.</p>
        <FormError error={login.error} />
        <TextField name="email" label="Email" type="email" autoComplete="username" required autoFocus />
        <TextField
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
        />
        <button className="primary" disabled={login.isPending}>
          Log in
        </button>
        <p>
          New here? <Link to="/register">Open an account for your company</Link>
        </p>
        <p className="hint">This is a portfolio project. It never sends a real invoice.</p>
      </form>
    </div>
  );
}
