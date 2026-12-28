import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ApiError, fake } from '../api';
import { showTime } from '../format';
import { FormError } from '../parts/fields';
import { useSession } from '../session';

interface Setting {
  mode: string;
  delayMs: number;
}
interface State {
  settings: { ae: Setting; zatca: Setting };
  received: {
    uuid: string;
    channel: 'ae' | 'zatca';
    copies: number;
    firstAt: string;
    result: string;
    problems: { message: string }[];
  }[];
}
const MODES = [
  ['accept', 'Accept', 'Checks the file and accepts it when it is right.'],
  ['reject', 'Reject', 'Refuses every new file.'],
  ['delay', 'Answer late', 'Waits before it answers.'],
  ['silent', 'Go silent', 'Takes the file and never answers.'],
  ['answer_twice', 'Answer twice', 'Sends a second answer that says the opposite.'],
  ['broken', 'Be out of order', 'Answers with a server error.'],
] as const;

export function TestProviderPage() {
  const channel = useSession().country === 'SA' ? 'zatca' : 'ae';
  const queries = useQueryClient();
  const { data, error } = useQuery({
    queryKey: ['fake'],
    queryFn: () => fake.get<State>(),
    refetchInterval: 1_000,
  });
  const change = useMutation<State, ApiError, Partial<Setting>>({
    mutationFn: (values) => fake.put({ [channel]: values }),
    onSuccess: (state) => queries.setQueryData(['fake'], state),
  });
  if (error) return <FormError error={error as ApiError} />;
  if (!data) return null;
  const setting = data.settings[channel];
  // This small app has one invented answer for clearing. It cannot call back twice.
  const modes = MODES.filter(([mode]) => channel === 'ae' || mode !== 'answer_twice');
  const received = data.received.filter((one) => one.channel === channel);
  return (
    <>
      <h1>Test provider</h1>
      <p>
        A second small app plays {channel === 'zatca' ? 'ZATCA' : 'the UAE provider'}. Choose how it behaves,
        send an invoice and watch the app recover. Every company here shares this setting.
      </p>
      <FormError error={change.error} />
      <fieldset className="modes">
        <legend>What should it do?</legend>
        {modes.map(([mode, label, text]) => (
          <label key={mode} className={setting.mode === mode ? 'mode chosen' : 'mode'}>
            <input
              type="radio"
              name="mode"
              checked={setting.mode === mode}
              onChange={() => change.mutate({ mode })}
            />
            <span>
              <strong>{label}</strong>
              <span>{text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {setting.mode === 'delay' && (
        <label>
          Wait{' '}
          <select
            value={setting.delayMs}
            onChange={(event) => change.mutate({ delayMs: Number(event.target.value) })}
          >
            {[2, 5, 15, 45].map((seconds) => (
              <option key={seconds} value={seconds * 1000}>
                {seconds} seconds
              </option>
            ))}
          </select>
        </label>
      )}
      <h2>Files it received</h2>
      {received.length === 0 ? (
        <p className="empty-list">Nothing yet. Send an invoice.</p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>First arrived</th>
                <th>ID in the file</th>
                <th className="number">Copies</th>
                <th>Answer</th>
              </tr>
            </thead>
            <tbody>
              {received.map((one) => (
                <tr key={one.uuid}>
                  <td className="nowrap">{showTime(one.firstAt)}</td>
                  <td className="code">{one.uuid}</td>
                  <td className="number">{one.copies}</td>
                  <td>
                    <span
                      className={`status ${one.result === 'accepted' ? 'good' : one.result === 'rejected' ? 'bad' : 'wait'}`}
                    >
                      {one.result === 'accepted'
                        ? 'Accepted'
                        : one.result === 'rejected'
                          ? 'Rejected'
                          : 'None yet'}
                    </span>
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
