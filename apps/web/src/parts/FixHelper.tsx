import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '../api';
import { useCanEdit, useSession } from '../session';
import { FormError } from './fields';

interface Suggestion {
  id: string;
  ruleCode: string;
  source: 'library' | 'ai';
  explanation: string;
  target: 'invoice' | 'customer' | 'company';
  changes: { field: string; label: string; from: string | null; to: string }[];
}
interface Answer {
  suggestions: Suggestion[];
  unknown: string[];
  isAiOn: boolean;
}

const WHERE = {
  invoice: 'On this invoice',
  customer: 'In the customer record, for every later invoice too',
  company: 'In your company details, for every later invoice too',
};

/** Explains codes and offers corrections. Nothing changes until a person approves it. */
export function FixHelper({ invoiceId }: { invoiceId: string }) {
  const canEdit = useCanEdit();
  const { role } = useSession();
  const queries = useQueryClient();
  const key = ['fixes', invoiceId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api.get<Suggestion[]>(`/invoices/${invoiceId}/fixes`),
  });
  const refresh = () =>
    Promise.all([key, ['invoice', invoiceId]].map((queryKey) => queries.invalidateQueries({ queryKey })));
  const ask = useMutation<Answer, ApiError>({
    mutationFn: () => api.post(`/invoices/${invoiceId}/fixes`),
    onSuccess: (answer) => {
      queries.setQueryData(key, answer.suggestions);
      return queries.invalidateQueries({ queryKey: ['invoice', invoiceId] });
    },
  });
  const decide = useMutation<unknown, ApiError, { id: string; action: 'approve' | 'dismiss' }>({
    mutationFn: ({ id, action }) => api.post(`/fixes/${id}/${action}`),
    onSettled: refresh,
  });
  if (!canEdit) return null;
  return (
    <section className="fixes">
      <div className="title-row">
        <h2>Help with these mistakes</h2>
        <button onClick={() => ask.mutate()} disabled={ask.isPending}>
          {ask.isPending ? 'Looking' : data?.length ? 'Look again' : 'Explain and suggest'}
        </button>
      </div>
      <FormError error={ask.error ?? decide.error} />
      {ask.data && ask.data.unknown.length > 0 && (
        <p className="notice wait">
          No explanation yet for {ask.data.unknown.join(', ')}. The message above comes from the official
          rules.
        </p>
      )}
      {data?.map((one) => (
        <article key={one.id} className="fix">
          <p>{one.explanation}</p>
          {one.changes.length > 0 && (
            <>
              <div className="second">{WHERE[one.target]}</div>
              <dl className="changes">
                {one.changes.map((change) => (
                  <div key={change.field}>
                    <dt>{change.label}</dt>
                    <dd>
                      <del>
                        <bdi>{change.from ?? 'empty'}</bdi>
                      </del>{' '}
                      <ins>
                        <bdi>{change.to}</bdi>
                      </ins>
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          <div className="actions">
            {one.changes.length > 0 &&
              (one.target === 'company' && role !== 'owner' ? (
                <span className="second">Only an owner can approve this.</span>
              ) : (
                <button
                  className="primary"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id: one.id, action: 'approve' })}
                >
                  Approve this change
                </button>
              ))}
            <button
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: one.id, action: 'dismiss' })}
            >
              Dismiss
            </button>
            <span className="second">
              {one.ruleCode}
              {one.source === 'ai' && ', written by AI. Read it before you trust it.'}
            </span>
          </div>
        </article>
      ))}
    </section>
  );
}
