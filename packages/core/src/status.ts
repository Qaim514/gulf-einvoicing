export type InvoiceStatus = 'draft' | 'issued' | 'accepted' | 'rejected';

/** The database enforces the same list, so a bug here cannot break it. */
const ALLOWED: Record<InvoiceStatus, InvoiceStatus[]> = {
  draft: ['issued'],
  issued: ['accepted', 'rejected'],
  rejected: ['issued'],
  accepted: [],
};

export const canMove = (from: InvoiceStatus, to: InvoiceStatus): boolean => ALLOWED[from].includes(to);

/** A draft can change, and so can a rejected invoice that is being fixed. */
export const canEdit = (status: InvoiceStatus): boolean => status === 'draft' || status === 'rejected';
