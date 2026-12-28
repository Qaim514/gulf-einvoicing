import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { api, type ApiError } from '../api';
import { monthsAgo, showDate, showTime, today } from '../format';
import { ChecksNav } from '../parts/ChecksNav';
import { FormError, readForm, TextField } from '../parts/fields';
import { useCanEdit, useSession } from '../session';

interface Difference {
  id: string;
  kind: 'missing_there' | 'missing_here' | 'doubled' | 'different';
  invoiceId: string | null;
  number: string;
  field: string | null;
  ours: string | null;
  theirs: string | null;
}
interface Run {
  id: string;
  fromDate: string;
  toDate: string;
  source: 'provider' | 'replies' | 'file';
  ours: number;
  theirs: number;
  matching: number;
  createdAt: string;
}
interface RunRow extends Run {
  person: string | null;
  differences: string;
}
const KINDS = {
  missing_there: 'Missing there',
  missing_here: 'Missing here',
  doubled: 'There more than once',
  different: 'Different',
};
const SOURCES = {
  provider: "The provider's list",
  replies: "ZATCA's saved replies",
  file: 'A CSV file',
};

export function ComparePage() {
  const canEdit = useCanEdit();
  const { country } = useSession();
  const queries = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const runs = useQuery({
    queryKey: ['reconciliations'],
    queryFn: () => api.get<RunRow[]>('/reconciliations'),
  });
  const open = useQuery({
    queryKey: ['reconciliations', openId],
    queryFn: () => api.get<Run & { differences: Difference[] }>(`/reconciliations/${openId}`),
    enabled: !!openId,
  });
  const compare = useMutation<Run, ApiError, Record<string, string>>({
    mutationFn: async ({ from = '', to = '' }) =>
      file
        ? api.post(`/reconciliations/file?${new URLSearchParams({ from, to })}`, await file.text())
        : api.post('/reconciliations', { from, to }),
    onSuccess: (run) => {
      setOpenId(run.id);
      return queries.invalidateQueries({ queryKey: ['reconciliations'] });
    },
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    compare.mutate(readForm(event.currentTarget));
  };
  return (
    <>
      <ChecksNav />
      <h1>Compare with {country === 'SA' ? 'ZATCA' : 'the provider'}</h1>
      <p>
        {country === 'SA'
          ? 'ZATCA gives no list of your invoices. This reads every file that ZATCA accepted again and compares it with your records.'
          : 'This asks the provider which invoices it accepted and compares its list with your records.'}{' '}
        You can also compare with a CSV file that has the columns number and total.
      </p>
      {canEdit && (
        <form onSubmit={submit}>
          <FormError error={compare.error} />
          <div className="grid">
            <TextField
              name="from"
              label="Issued from"
              type="date"
              required
              defaultValue={monthsAgo(1)}
              error={compare.error}
            />
            <TextField
              name="to"
              label="to"
              type="date"
              required
              defaultValue={today()}
              error={compare.error}
            />
            <div className="field wide">
              <label htmlFor="statement">CSV file, if you have one</label>
              <input
                id="statement"
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </div>
          </div>
          <button className="primary" disabled={compare.isPending}>
            {compare.isPending ? 'Comparing' : 'Compare'}
          </button>
        </form>
      )}
      {open.data && <Result run={open.data} />}
      <h2>Earlier comparisons</h2>
      {runs.data?.length === 0 && <p className="empty-list">None yet.</p>}
      {!!runs.data?.length && (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Issued</th>
                <th>Compared with</th>
                <th className="number">Differences</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {runs.data.map((run) => (
                <tr key={run.id}>
                  <td className="nowrap">
                    {showTime(run.createdAt)}
                    <div className="second">{run.person}</div>
                  </td>
                  <td>
                    {showDate(run.fromDate)} to {showDate(run.toDate)}
                  </td>
                  <td>{SOURCES[run.source]}</td>
                  <td className="number">{run.differences}</td>
                  <td>
                    <button onClick={() => setOpenId(run.id)}>Show</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Result({ run }: { run: Run & { differences: Difference[] } }) {
  return (
    <section>
      <h2>
        {showDate(run.fromDate)} to {showDate(run.toDate)}
      </h2>
      {run.differences.length === 0 ? (
        <p className="notice good" role="status">
          No differences. {run.matching.toLocaleString('en')} invoices are the same on both sides.
        </p>
      ) : (
        <>
          <p className="notice bad" role="alert">
            {run.differences.length.toLocaleString('en')}{' '}
            {run.differences.length === 1 ? 'difference' : 'differences'}. You have{' '}
            {run.ours.toLocaleString('en')} invoices, they have {run.theirs.toLocaleString('en')}, and{' '}
            {run.matching.toLocaleString('en')} are the same.
          </p>
          <div className="table-frame">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Difference</th>
                  <th className="number">Here</th>
                  <th className="number">There</th>
                </tr>
              </thead>
              <tbody>
                {run.differences.map((one) => (
                  <tr key={one.id}>
                    <td>
                      {one.invoiceId ? (
                        <Link to={`/invoices/${one.invoiceId}`}>{one.number}</Link>
                      ) : (
                        one.number
                      )}
                    </td>
                    <td>
                      {KINDS[one.kind]}
                      {one.field && `: ${one.field}`}
                    </td>
                    <td className="number">{one.ours ?? 'nothing'}</td>
                    <td className="number">{one.theirs ?? 'nothing'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
