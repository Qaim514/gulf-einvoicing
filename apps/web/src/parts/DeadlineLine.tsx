import { useNavigate } from 'react-router';
import { timeLeft } from '../format';

export interface Waiting {
  id: string;
  number: string;
  sendDeadlineAt: string;
}

/** Every waiting invoice on one line. It moves right as its time runs out, so a late one stands out at once. */
export function DeadlineLine({ waiting, hours }: { waiting: Waiting[]; hours: number }) {
  const navigate = useNavigate();
  if (waiting.length === 0) return null;
  const now = Date.now();
  const isDays = hours > 48;
  const steps = isDays ? [14, 10, 7, 3, 1] : [24, 18, 12, 6, 2];
  const total = hours * 3_600_000;
  // The last tenth of the line is for invoices that are already late.
  const place = (left: number) => (left < 0 ? 95 : 1 + 89 * (1 - Math.min(left, total) / total));
  return (
    <figure className="deadline">
      <figcaption>
        {isDays ? 'Time left before the 14-day limit' : 'Time left before the 24-hour limit'}, for{' '}
        {waiting.length} {waiting.length === 1 ? 'invoice' : 'invoices'} without an answer
      </figcaption>
      <div className="line">
        <div className="late-zone">Late</div>
        {steps.map((step) => (
          <span
            key={step}
            className="step"
            style={{ left: `${place(step * (isDays ? 24 : 1) * 3_600_000)}%` }}
          >
            {step} {isDays ? (step === 1 ? 'day' : 'days') : 'h'}
          </span>
        ))}
        {waiting.map((one) => {
          const left = Date.parse(one.sendDeadlineAt) - now;
          const tone = left < 0 ? 'bad' : left < 4 * 3_600_000 ? 'wait' : 'calm';
          return (
            <button
              key={one.id}
              className={`tick ${tone}`}
              style={{ left: `${place(left)}%` }}
              title={`${one.number}: ${timeLeft(one.sendDeadlineAt)}`}
              aria-label={`${one.number}, ${timeLeft(one.sendDeadlineAt)}`}
              onClick={() => navigate(`/invoices/${one.id}`)}
            />
          );
        })}
      </div>
    </figure>
  );
}
