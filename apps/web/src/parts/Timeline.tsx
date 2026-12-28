import { showTime } from '../format';
import type { TimelineEvent } from '../types';

export function Timeline({ events }: { events: TimelineEvent[] }) {
  return (
    <ol className="timeline">
      {events.toReversed().map((event, index) => (
        <li key={`${event.at}-${index}`} className={event.kind}>
          <strong>{event.title}</strong>
          {event.person && ` by ${event.person}`}
          {event.detail && <div>{event.detail}</div>}
          <time dateTime={event.at}>{showTime(event.at)}</time>
        </li>
      ))}
    </ol>
  );
}
