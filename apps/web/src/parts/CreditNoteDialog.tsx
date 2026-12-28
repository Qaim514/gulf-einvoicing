import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, type ApiError } from '../api';
import { showNumber } from '../format';
import type { Details } from '../types';
import { EditDialog } from './EditDialog';
import { FormError, readForm, SelectField, TextField } from './fields';

const UAE_REASONS = [
  { code: 'DL8.61.1.A', label: 'The supply was cancelled' },
  { code: 'DL8.61.1.B', label: 'The tax treatment changed' },
  { code: 'DL8.61.1.C', label: 'The agreed price changed' },
  { code: 'DL8.61.1.D', label: 'Goods or services were returned' },
  { code: 'DL8.61.1.E', label: 'The tax was charged by mistake' },
];

export function CreditNoteDialog({ details, onClose }: { details: Details; onClose: () => void }) {
  const navigate = useNavigate();
  const [isPart, setIsPart] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const create = useMutation<{ id: string }, ApiError, object>({
    mutationFn: (body) =>
      api.post(`/invoices/${details.invoice.id}/credit-notes`, body, { 'idempotency-key': key }),
    onSuccess: ({ id }) => navigate(`/invoices/${id}`),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { reason, reasonCode, ...quantities } = readForm(event.currentTarget);
    const lines = isPart
      ? Object.entries(quantities)
          .filter(([, quantity]) => Number(quantity) > 0)
          .map(([position, quantity]) => ({ position: Number(position), quantity }))
      : undefined;
    create.mutate({ reason, reasonCode, lines });
  };
  return (
    <EditDialog title={`Correct ${details.invoice.number}`} onClose={onClose}>
      <form onSubmit={submit}>
        <FormError error={create.error} />
        <TextField name="reason" label="Why are you correcting it?" required autoFocus error={create.error} />
        {details.company.country === 'AE' && (
          <SelectField name="reasonCode" label="Official reason" options={UAE_REASONS} />
        )}
        <label className="check">
          <input type="checkbox" checked={isPart} onChange={(event) => setIsPart(event.target.checked)} />{' '}
          Correct only a part
        </label>
        {isPart &&
          details.lines.map((line) => (
            <TextField
              key={line.position}
              name={String(line.position)}
              label={`${line.name}: quantity to take back`}
              type="number"
              min="0"
              max={line.quantity}
              step="any"
              defaultValue="0"
              hint={`Up to ${showNumber(line.quantity)}`}
            />
          ))}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={create.isPending}>
            Make credit note
          </button>
        </div>
      </form>
    </EditDialog>
  );
}
