import { TIME_ZONE, type Country } from './types.js';

/** Neither country changes its clocks, so the distance to UTC is fixed. */
const OFFSET: Record<Country, string> = { SA: '+03:00', AE: '+04:00' };

/** The date and time on the wall in Riyadh or Dubai. */
export function localDateTime(country: Country, at: Date): { date: string; time: string } {
  const text = at.toLocaleString('sv-SE', { timeZone: TIME_ZONE[country] });
  return { date: text.slice(0, 10), time: text.slice(11, 19) };
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The last moment to send an invoice, or null when there is no fixed limit.
 * Saudi consumer invoices: 24 hours after issue. Saudi business invoices are cleared
 * before the buyer gets them. UAE: 14 days from the supply, which fits a seller
 * registered for VAT.
 */
export function sendDeadline(
  invoice: { country: Country; buyerType: 'business' | 'consumer'; supplyDate: string },
  issuedAt: Date,
): Date | null {
  if (invoice.country === 'SA')
    return invoice.buyerType === 'consumer' ? new Date(issuedAt.getTime() + 24 * 3_600_000) : null;
  return new Date(`${addDays(invoice.supplyDate, 14)}T23:59:59${OFFSET.AE}`);
}
