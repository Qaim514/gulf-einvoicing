import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { api, type ApiError } from '../api';
import { monthsAgo, showDate, showTime, today } from '../format';
import { ChecksNav } from '../parts/ChecksNav';
import { FormError, readForm, SelectField, TextField } from '../parts/fields';
import { useCanEdit } from '../session';

interface Rules {
  official: {
    name: string;
    version: string;
    validFrom: string;
    validTo: string | null;
    isCurrent: boolean;
    isInstalled: boolean;
  }[];
  own: {
    code: string;
    title: string;
    source: string;
    sourceVersion: string;
    checkedOn: string;
    validFrom: string;
    validTo?: string;
  }[];
}
interface Replay {
  id: string;
  fromDate: string;
  toDate: string;
  ruleVersion: string;
  status: 'waiting' | 'running' | 'done' | 'failed';
  total: number;
  checked: number;
  error: string | null;
  createdAt: string;
}
interface ReplayDetails extends Replay {
  rules: { ruleCode: string; change: 'new' | 'gone'; level: string; message: string; invoices: string }[];
  examples: { ruleCode: string; change: 'new' | 'gone'; id: string; number: string }[];
}
const isOpen = (replay?: Replay) => replay?.status === 'waiting' || replay?.status === 'running';

export function RulesPage() {
  const canEdit = useCanEdit();
  const queries = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ['rules'], queryFn: () => api.get<Rules>('/rules') });
  const replays = useQuery({ queryKey: ['replays'], queryFn: () => api.get<Replay[]>('/replays') });
  const id = openId ?? replays.data?.[0]?.id;
  const open = useQuery({
    queryKey: ['replays', id],
    queryFn: () => api.get<ReplayDetails>(`/replays/${id}`),
    enabled: !!id,
    refetchInterval: (query) => (isOpen(query.state.data) ? 700 : false),
  });
  const start = useMutation<Replay, ApiError, Record<string, string>>({
    mutationFn: (values) => api.post('/replays', values),
    onSuccess: (replay) => {
      setOpenId(replay.id);
      return queries.invalidateQueries({ queryKey: ['replays'] });
    },
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    start.mutate(readForm(event.currentTarget));
  };
  if (!data) return <ChecksNav />;
  return (
    <>
      <ChecksNav />
      <h1>Rule versions</h1>
      <p>
        Old and new rules stay next to each other. The issue date of an invoice decides which ones it must
        pass.
      </p>
      <ul className="versions">
        {data.official.map((set) => (
          <li key={set.version} className={set.isCurrent ? 'version current' : 'version'}>
            <strong>
              {set.name} {set.version}
            </strong>
            <span>
              {set.validTo
                ? `${showDate(set.validFrom)} to ${showDate(set.validTo)}`
                : `Since ${showDate(set.validFrom)}`}
            </span>
            {set.isCurrent && <span className="status good">In use</span>}
            {!set.isInstalled && <span className="status wait">Not installed</span>}
          </li>
        ))}
      </ul>

      <h2>Check old invoices with another version</h2>
      <p>
        This reads the files you already sent and shows what the other version says about them. It changes
        nothing and sends nothing.
      </p>
      {data.official.length < 2 && (
        <p className="hint">
          Only one version is known for your country, so there is nothing to compare yet.
        </p>
      )}
      {canEdit && (
        <form onSubmit={submit}>
          <FormError error={start.error} />
          <div className="grid">
            <TextField
              name="from"
              label="Issued from"
              type="date"
              required
              defaultValue={monthsAgo(1)}
              error={start.error}
            />
            <TextField name="to" label="to" type="date" required defaultValue={today()} error={start.error} />
            <SelectField
              name="ruleDate"
              label="Version"
              options={data.official.map((set) => ({
                code: set.validFrom,
                label: `${set.name} ${set.version}`,
              }))}
              error={start.error}
            />
          </div>
          <button className="primary" disabled={start.isPending}>
            Check them
          </button>
        </form>
      )}
      {open.data && <ReplayResult replay={open.data} />}
      {(replays.data?.length ?? 0) > 1 && (
        <p>
          <label>
            Earlier checks{' '}
            <select value={id} onChange={(event) => setOpenId(event.target.value)}>
              {replays.data!.map((one) => (
                <option key={one.id} value={one.id}>
                  {showTime(one.createdAt)}, {one.ruleVersion}
                </option>
              ))}
            </select>
          </label>
        </p>
      )}

      <h2>Our own rules</h2>
      <p>These run first, because they say in plain words what is wrong.</p>
      <div className="table-frame">
        <table>
          <thead>
            <tr>
              <th>Rule</th>
              <th>Applies</th>
              <th>Last compared with its source</th>
            </tr>
          </thead>
          <tbody>
            {data.own.map((rule) => (
              <tr key={rule.code}>
                <td>
                  {rule.title}
                  <div className="second">
                    {rule.source.startsWith('https://') ? (
                      <a href={rule.source} target="_blank" rel="noreferrer">
                        {rule.code}
                      </a>
                    ) : (
                      rule.code
                    )}
                    , {rule.sourceVersion}
                  </div>
                </td>
                <td>
                  {rule.validTo
                    ? `${showDate(rule.validFrom)} to ${showDate(rule.validTo)}`
                    : rule.validFrom <= '2018-01-01'
                      ? 'Always'
                      : `Since ${showDate(rule.validFrom)}`}
                </td>
                <td className="nowrap">{showDate(rule.checkedOn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ReplayResult({ replay }: { replay: ReplayDetails }) {
  const title = `${showDate(replay.fromDate)} to ${showDate(replay.toDate)} with ${replay.ruleVersion}`;
  if (replay.status === 'failed') return <p className="notice bad">This check stopped. {replay.error}</p>;
  if (isOpen(replay))
    return (
      <p className="notice wait" role="status">
        <span>{title}</span>
        <progress value={replay.checked} max={Math.max(replay.total, 1)} />
        <span>
          {replay.checked.toLocaleString('en')} of {replay.total.toLocaleString('en')} files
        </span>
      </p>
    );
  if (replay.rules.length === 0)
    return (
      <p className="notice good" role="status">
        {title}: nothing changes for {replay.checked.toLocaleString('en')} files.
      </p>
    );
  return (
    <section>
      <h3>{title}</h3>
      <div className="table-frame">
        <table>
          <thead>
            <tr>
              <th>What this version says</th>
              <th className="number">Invoices</th>
              <th>Examples</th>
            </tr>
          </thead>
          <tbody>
            {replay.rules.map((rule) => (
              <tr key={rule.ruleCode + rule.change}>
                <td>
                  <span className={`status ${rule.change === 'new' ? 'bad' : 'good'}`}>
                    {rule.change === 'new' ? 'New mistake' : 'No longer a mistake'}
                  </span>{' '}
                  {rule.message}
                  <div className="second">{rule.ruleCode}</div>
                </td>
                <td className="number">{Number(rule.invoices).toLocaleString('en')}</td>
                <td>
                  {replay.examples
                    .filter((one) => one.ruleCode === rule.ruleCode && one.change === rule.change)
                    .slice(0, 5)
                    .map((one) => (
                      <div key={one.id}>
                        <Link to={`/invoices/${one.id}`}>{one.number}</Link>
                      </div>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
