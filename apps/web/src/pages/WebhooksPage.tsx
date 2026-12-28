import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, Fragment, useState } from 'react';
import { type WebhookEvent, webhookEvents } from '@gulf/contracts';
import { api, type ApiError } from '../api';
import { showTime } from '../format';
import { EditDialog } from '../parts/EditDialog';
import { FormError, TextField } from '../parts/fields';
import { ShowOnce } from '../parts/ShowOnce';
import { ConnectNav } from '../parts/Tabs';

interface Webhook {
  id: string;
  url: string;
  events: WebhookEvent[];
  waiting: number;
  failed: number;
}
interface Message {
  id: string;
  event: WebhookEvent | 'test';
  tries: number;
  nextTryAt: string | null;
  deliveredAt: string | null;
  lastError: string | null;
  createdAt: string;
}
const EVENTS: Record<WebhookEvent, string> = {
  'invoice.issued': 'An invoice got its number',
  'invoice.accepted': 'An invoice was accepted',
  'invoice.rejected': 'An invoice was rejected',
  'received_invoice.arrived': 'A supplier invoice came in',
};

export function WebhooksPage() {
  const queries = useQueryClient();
  const [isAdding, setIsAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: ['webhooks'],
    queryFn: () => api.get<Webhook[]>('/webhooks'),
    refetchInterval: 5_000,
  });
  const change = useMutation<unknown, ApiError, () => Promise<unknown>>({
    mutationFn: (action) => action(),
    onSuccess: () =>
      Promise.all([
        queries.invalidateQueries({ queryKey: ['webhooks'] }),
        queries.invalidateQueries({ queryKey: ['webhook-messages'] }),
      ]),
  });
  return (
    <>
      <ConnectNav />
      <div className="title-row">
        <h1>Webhooks</h1>
        <button className="primary" onClick={() => setIsAdding(true)}>
          Add a webhook
        </button>
      </div>
      <p>
        The app calls your address when something happens, so your program does not have to keep asking. Each
        message is signed. If your address does not answer, the app tries again for about 10 hours.
      </p>
      <FormError error={change.error} />
      {data?.length === 0 ? (
        <p className="empty-list">No webhooks yet.</p>
      ) : (
        <div className="table-frame">
          <table>
            <thead>
              <tr>
                <th>Address</th>
                <th>Tells you when</th>
                <th>Messages</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((hook) => (
                <Fragment key={hook.id}>
                  <tr>
                    <td className="code">{hook.url}</td>
                    <td>
                      {hook.events.map((event) => (
                        <div key={event}>{EVENTS[event]}</div>
                      ))}
                    </td>
                    <td>
                      <button
                        className="link"
                        aria-expanded={open === hook.id}
                        onClick={() => setOpen(open === hook.id ? null : hook.id)}
                      >
                        {open === hook.id ? 'Hide messages' : 'Show messages'}
                      </button>
                      {hook.waiting > 0 && <div className="second">{hook.waiting} waiting</div>}
                      {hook.failed > 0 && <div className="second">{hook.failed} not delivered</div>}
                    </td>
                    <td>
                      <div className="actions">
                        <button
                          onClick={() => {
                            setOpen(hook.id);
                            change.mutate(() => api.post(`/webhooks/${hook.id}/test`));
                          }}
                        >
                          Send a test
                        </button>
                        <button onClick={() => change.mutate(() => api.delete(`/webhooks/${hook.id}`))}>
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                  {open === hook.id && (
                    <tr>
                      <td colSpan={4}>
                        <Messages
                          id={hook.id}
                          sendAgain={(id) =>
                            change.mutate(() => api.post(`/webhook-messages/${id}/send-again`))
                          }
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isAdding && <WebhookDialog onClose={() => setIsAdding(false)} />}
    </>
  );
}

function Messages({ id, sendAgain }: { id: string; sendAgain: (id: string) => void }) {
  const { data } = useQuery({
    queryKey: ['webhook-messages', id],
    queryFn: () => api.get<Message[]>(`/webhooks/${id}/messages`),
    refetchInterval: 2_000,
  });
  if (!data) return null;
  if (data.length === 0) return <p className="empty-list">Nothing sent yet. Send a test to try it.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>Time</th>
          <th>Message</th>
          <th>Result</th>
          <th>Again</th>
        </tr>
      </thead>
      <tbody>
        {data.map((message) => (
          <tr key={message.id}>
            <td className="nowrap">{showTime(message.createdAt)}</td>
            <td>{message.event === 'test' ? 'Test message' : EVENTS[message.event]}</td>
            <td>
              {message.deliveredAt ? (
                <span className="status good">Delivered</span>
              ) : message.nextTryAt ? (
                <span className="status wait">{message.tries > 0 ? 'Trying again' : 'Waiting'}</span>
              ) : (
                <span className="status bad">Not delivered</span>
              )}
              {!message.deliveredAt && message.lastError && <div className="second">{message.lastError}</div>}
            </td>
            <td>
              <button onClick={() => sendAgain(message.id)}>Send again</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WebhookDialog({ onClose }: { onClose: () => void }) {
  const queries = useQueryClient();
  const create = useMutation<{ secret: string }, ApiError, { url: string; events: string[] }>({
    mutationFn: (values) => api.post('/webhooks', values),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['webhooks'] }),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({ url: String(form.get('url')), events: form.getAll('events').map(String) });
  };
  if (create.data)
    return (
      <EditDialog title="Copy the signing secret now" onClose={onClose}>
        <p>
          You cannot see it again. Your program uses it to check that a message really comes from this app.
        </p>
        <ShowOnce label="Signing secret" value={create.data.secret} onClose={onClose} />
      </EditDialog>
    );
  const eventsError = create.error?.at('events');
  return (
    <EditDialog title="Add a webhook" onClose={onClose}>
      <form onSubmit={submit}>
        <FormError error={create.error} />
        <TextField
          name="url"
          label="Address"
          type="url"
          required
          placeholder="https://example.com/hook"
          error={create.error}
        />
        <fieldset>
          <legend>Tell this address when</legend>
          {webhookEvents.map((event) => (
            <label className="check" key={event}>
              <input
                type="checkbox"
                name="events"
                value={event}
                defaultChecked={event === 'invoice.accepted' || event === 'invoice.rejected'}
              />{' '}
              {EVENTS[event]}
            </label>
          ))}
          {eventsError && <p className="field-error">{eventsError}</p>}
        </fieldset>
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={create.isPending}>
            Add webhook
          </button>
        </div>
      </form>
    </EditDialog>
  );
}
