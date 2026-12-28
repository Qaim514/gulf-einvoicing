import type { InvoiceStatus, SendResult } from '../types';

/** One word for where an invoice is. "No reply" is not a status of its own, so it comes from the last try. */
export function statusOf(
  status: InvoiceStatus,
  sending?: SendResult | null,
): { label: string; tone: string } {
  if (status === 'draft') return { label: 'Draft', tone: 'plain' };
  if (status === 'accepted') return { label: 'Accepted', tone: 'good' };
  if (status === 'rejected') return { label: 'Rejected', tone: 'bad' };
  if (sending === 'no_reply') return { label: 'No reply yet', tone: 'wait' };
  return { label: 'On its way', tone: 'wait' };
}

export function StatusMark(props: { status: InvoiceStatus; sending?: SendResult | null }) {
  const { label, tone } = statusOf(props.status, props.sending);
  return <span className={`status ${tone}`}>{label}</span>;
}
