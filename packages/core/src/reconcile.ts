import { dec } from './money.js';

/** One invoice as one side knows it. A statement from a file may have no uuid, date or currency. */
export interface StatementEntry {
  number: string;
  uuid?: string | null;
  date?: string | null;
  currency?: string | null;
  tax?: string | null;
  total: string;
}
export interface OwnEntry extends StatementEntry {
  invoiceId: string;
  uuid: string;
  status: 'issued' | 'accepted' | 'rejected';
}
export type DifferenceKind = 'missing_there' | 'missing_here' | 'doubled' | 'different';
export interface Difference {
  kind: DifferenceKind;
  invoiceId: string | null;
  number: string;
  uuid: string | null;
  field: string | null;
  ours: string | null;
  theirs: string | null;
}
export interface Reconciliation {
  matching: number;
  differences: Difference[];
}

const STATUS = { issued: 'no answer yet', accepted: 'accepted', rejected: 'rejected' };

/**
 * Compares our invoices with the list of invoices that the other side accepted.
 * An invoice that is still waiting for its answer may be missing there. That is not a mistake.
 */
export function reconcile(ours: readonly OwnEntry[], theirs: readonly StatementEntry[]): Reconciliation {
  const byUuid = new Map(ours.map((entry) => [entry.uuid, entry]));
  const byNumber = new Map(ours.map((entry) => [entry.number, entry]));
  const found = new Map<OwnEntry, StatementEntry[]>();
  const differences: Difference[] = [];
  for (const entry of theirs) {
    const mine = (entry.uuid && byUuid.get(entry.uuid)) || byNumber.get(entry.number);
    if (mine) found.set(mine, [...(found.get(mine) ?? []), entry]);
    else
      differences.push({
        kind: 'missing_here',
        invoiceId: null,
        number: entry.number,
        uuid: entry.uuid ?? null,
        field: null,
        ours: null,
        theirs: entry.total,
      });
  }

  let matching = 0;
  for (const mine of ours) {
    const entries = found.get(mine) ?? [];
    const before = differences.length;
    const report = (kind: DifferenceKind, field: string | null, own: string | null, other: string | null) =>
      differences.push({
        kind,
        invoiceId: mine.invoiceId,
        number: mine.number,
        uuid: mine.uuid,
        field,
        ours: own,
        theirs: other,
      });
    const [first] = entries;
    if (!first) {
      if (mine.status === 'accepted') report('missing_there', null, mine.total, null);
      continue;
    }
    if (entries.length > 1) report('doubled', null, '1', String(entries.length));
    if (mine.status !== 'accepted') report('different', 'status', STATUS[mine.status], STATUS.accepted);
    if (first.uuid && first.uuid !== mine.uuid) report('different', 'file ID', mine.uuid, first.uuid);
    if (first.number !== mine.number) report('different', 'number', mine.number, first.number);
    for (const field of ['date', 'currency'] as const)
      if (first[field] && mine[field] && first[field] !== mine[field])
        report('different', field, mine[field], first[field]);
    for (const field of ['tax', 'total'] as const)
      if (first[field] && mine[field] && !dec(first[field]).equals(dec(mine[field])))
        report('different', field, mine[field], first[field]);
    if (differences.length === before) matching += 1;
  }
  return { matching, differences };
}
