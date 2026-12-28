const digits = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** For showing only. All maths happens with exact decimals elsewhere. */
export const showMoney = (value: string, currency?: string): string => {
  const [whole = '0', part = '00'] = value.split('.');
  const text = `${BigInt(whole).toLocaleString('en')}.${part.padEnd(2, '0')}`;
  return currency ? `${text} ${currency}` : text;
};
export const showNumber = (value: string): string =>
  value.includes('.') ? value.replace(/\.?0+$/, '') : value;
export const showPrice = (value: string): string => {
  const short = showNumber(value);
  return (short.split('.')[1] ?? '').length > 2 ? short : digits.format(Number(short));
};
export const showDate = (value: string | null): string =>
  value
    ? new Date(`${value}T00:00:00`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';
export const today = (): string => new Date().toLocaleDateString('sv-SE');
export function monthsAgo(count: number): string {
  const date = new Date();
  date.setMonth(date.getMonth() - count);
  return date.toLocaleDateString('sv-SE');
}
export const showTime = (value: string): string =>
  new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

/** "2 h 10 min" or "3 days". */
export function showSpan(ms: number): string {
  const minutes = Math.max(0, Math.round(Math.abs(ms) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.floor(minutes / 1440)} days`;
}
export const timeLeft = (deadline: string, now = Date.now()): string => {
  const left = Date.parse(deadline) - now;
  return left < 0 ? `${showSpan(left)} late` : `${showSpan(left)} left`;
};
