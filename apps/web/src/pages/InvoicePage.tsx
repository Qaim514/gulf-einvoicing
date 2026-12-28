import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../api';
import { showDate, showTime, timeLeft } from '../format';
import { CreditNoteDialog } from '../parts/CreditNoteDialog';
import { FixHelper } from '../parts/FixHelper';
import { InvoicePaper } from '../parts/InvoicePaper';
import { statusOf, StatusMark } from '../parts/status';
import { Timeline } from '../parts/Timeline';
import { useCanEdit } from '../session';
import type { Details } from '../types';

const SOURCES: Record<string, string> = {
  app: 'Our rules',
  zatca_tool: 'ZATCA rule file',
  pint_ae: 'PINT AE rule file',
  authority: 'The authority',
};

/** A new key for each invoice, so an open dialog or message never moves along to the next one. */
export function InvoicePage() {
  const { id = '' } = useParams();
  return <InvoiceView key={id} id={id} />;
}

function InvoiceView({ id }: { id: string }) {
  const canEdit = useCanEdit();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [isCrediting, setIsCrediting] = useState(false);
  // One key for one intention: pressing twice or losing the connection cannot send twice.
  const sendKey = useRef(crypto.randomUUID());
  const { data, error } = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => api.get<Details>(`/invoices/${id}`),
    refetchInterval: (query) => (query.state.data?.invoice.status === 'issued' ? 1_000 : false),
  });
  const refresh = () => queries.invalidateQueries({ queryKey: ['invoice', id] });
  const send = useMutation<unknown, ApiError>({
    mutationFn: () => api.post(`/invoices/${id}/issue`, {}, { 'idempotency-key': sendKey.current }),
    onSettled: () => {
      sendKey.current = crypto.randomUUID();
      return refresh();
    },
  });
  const check = useMutation<{ ok: boolean; officialRulesRan: boolean }, ApiError>({
    mutationFn: () => api.post(`/invoices/${id}/check`),
    onSettled: refresh,
  });
  const retry = useMutation<unknown, ApiError, string>({
    mutationFn: (document) => api.post(`/documents/${document}/retry`),
    onSettled: refresh,
  });
  const remove = useMutation<unknown, ApiError>({
    mutationFn: () => api.delete(`/invoices/${id}`),
    onSuccess: () => navigate('/invoices'),
  });

  if (error) return <p className="notice bad">{error.message}</p>;
  if (!data) return null;
  const { invoice, documents, submissions, problems, creditNotes, original } = data;
  const last = submissions.at(-1);
  const isRetry = !!last && last.tryNumber > 1 && (last.result === 'queued' || last.result === 'sending');
  const isOpen = invoice.status === 'draft' || invoice.status === 'rejected';
  const document = documents.at(-1);
  const failed = [send.error, check.error, retry.error, remove.error].find(Boolean);
  const authority = problems.filter((problem) => problem.source === 'authority');
  const own = problems.filter((problem) => problem.source !== 'authority');
  const name = invoice.type === 'credit_note' ? 'credit note' : 'invoice';

  return (
    <>
      <div className="title-row">
        <h1>
          {invoice.number ?? `Draft ${name}`}{' '}
          <StatusMark status={invoice.status} sending={isRetry ? 'no_reply' : last?.result} />
        </h1>
        <div className="actions">
          {canEdit && invoice.status === 'draft' && (
            <button onClick={() => remove.mutate()} disabled={remove.isPending}>
              Delete draft
            </button>
          )}
          {canEdit && isOpen && (
            <>
              <button onClick={() => check.mutate()} disabled={check.isPending}>
                {check.isPending ? 'Checking' : 'Check'}
              </button>
              <Link className="button" to={`/invoices/${id}/edit`}>
                {invoice.status === 'rejected' ? 'Fix it' : 'Edit'}
              </Link>
              <button className="primary" onClick={() => send.mutate()} disabled={send.isPending}>
                {send.isPending ? 'Sending' : `Send ${name}`}
              </button>
            </>
          )}
          {document && (
            <a className="button" href={`/api/documents/${document.id}/pdf`} target="_blank" rel="noreferrer">
              Open PDF
            </a>
          )}
          {canEdit && invoice.type === 'invoice' && invoice.status === 'accepted' && (
            <button onClick={() => setIsCrediting(true)}>Correct with a credit note</button>
          )}
        </div>
      </div>

      {failed && failed.findings.length === 0 && (
        <p className="notice bad" role="alert">
          {failed.message}
        </p>
      )}
      {check.data?.ok && problems.length === 0 && (
        <p className="notice good" role="status">
          No mistakes found
          {check.data.officialRulesRan
            ? ', also with the official rule files'
            : ' by our own rules. The official rule files are not installed'}
          .
        </p>
      )}
      {isRetry && document && (
        <p className="notice wait" role="status">
          <span>
            Nobody answered yet. The same file goes again{' '}
            {data.nextTryAt ? `at ${showTime(data.nextTryAt)}` : 'now'}, so it cannot arrive as a second
            invoice.
          </span>
          {canEdit && <button onClick={() => retry.mutate(document.id)}>Send again now</button>}
        </p>
      )}
      {invoice.status === 'rejected' && <ProblemList title="Why it was rejected" problems={authority} />}
      {own.length > 0 && <ProblemList title="Fix this before you send it" problems={own} />}

      {isOpen && problems.length > 0 && <FixHelper invoiceId={id} />}

      <div className="two-columns">
        <InvoicePaper
          details={data}
          stamp={
            invoice.status === 'accepted' || invoice.status === 'rejected' ? statusOf(invoice.status) : null
          }
        />
        <div className="side">
          {invoice.sendDeadlineAt && invoice.status !== 'accepted' && (
            <p>
              Time limit: <strong>{timeLeft(invoice.sendDeadlineAt)}</strong>
            </p>
          )}
          {original && (
            <p>
              Corrects <Link to={`/invoices/${original.id}`}>{original.number}</Link>. {invoice.creditReason}
            </p>
          )}
          {creditNotes.length > 0 && (
            <>
              <h2>Credit notes</h2>
              <ul className="plain-list">
                {creditNotes.map((note) => (
                  <li key={note.id}>
                    <Link to={`/invoices/${note.id}`}>{note.number ?? 'Draft'}</Link>{' '}
                    <StatusMark status={note.status} />
                  </li>
                ))}
              </ul>
            </>
          )}
          <h2>What happened</h2>
          <Timeline events={data.timeline} />
          {documents.length > 0 && (
            <>
              <h2>Original files</h2>
              <ul className="files">
                {documents.toReversed().map((file) => (
                  <li key={file.id}>
                    <a href={`/api/documents/${file.id}/xml`}>Download XML</a>{' '}
                    <span className="second">{showDate(file.createdAt.slice(0, 10))}</span>
                    <dl>
                      <dt>ID</dt>
                      <dd>{file.uuid}</dd>
                      {file.counter && (
                        <>
                          <dt>Counter</dt>
                          <dd>{file.counter}</dd>
                          <dt>Hash</dt>
                          <dd>{file.hash}</dd>
                        </>
                      )}
                    </dl>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
      {isCrediting && <CreditNoteDialog details={data} onClose={() => setIsCrediting(false)} />}
    </>
  );
}

function ProblemList({ title, problems }: { title: string; problems: Details['problems'] }) {
  return (
    <section className="problems">
      <h2>{title}</h2>
      <ul>
        {problems.map((problem) => (
          <li key={problem.id} className={problem.level}>
            {problem.message}
            <div className="second">
              {SOURCES[problem.source]}, {problem.ruleCode}
            </div>
          </li>
        ))}
        {problems.length === 0 && (
          <li className="error">The authority gave no reason. Look at the reply in the history.</li>
        )}
      </ul>
    </section>
  );
}
