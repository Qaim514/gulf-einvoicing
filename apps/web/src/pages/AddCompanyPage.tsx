import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { api, type ApiError } from '../api';
import { CompanyFields } from '../parts/CompanyFields';
import { FormError, readForm } from '../parts/fields';

export function AddCompanyPage() {
  const queries = useQueryClient();
  const navigate = useNavigate();
  const add = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: (company) => api.post('/companies', company),
    onSuccess: async () => {
      await queries.resetQueries();
      navigate('/');
    },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate(readForm(event.currentTarget));
      }}
    >
      <h1>Add a company</h1>
      <p>
        You become its owner. It has its own customers, numbers and certificates. Nobody from your other
        companies can see it until you add them.
      </p>
      <FormError error={add.error} />
      <fieldset>
        <legend>The new company</legend>
        <CompanyFields error={add.error} />
      </fieldset>
      <button className="primary" disabled={add.isPending}>
        Add company
      </button>
    </form>
  );
}
