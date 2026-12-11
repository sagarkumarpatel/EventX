import type { EventDto } from '@eventx/shared-types';
import Link from 'next/link';

export function EventCard({ event, bookingCount }: { event: EventDto; bookingCount?: number }) {
  const startDate = new Date(event.startsAt);
  const formattedDate = startDate.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const formattedTime = startDate.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <article className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow-md">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
              {event.category}
            </span>
            {bookingCount !== undefined && (
              <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                {bookingCount > 0 ? `${bookingCount} booked` : 'Popular'}
              </span>
            )}
          </div>
          <span className="text-xs font-medium text-slate-500">
            {formattedDate} · {formattedTime}
          </span>
        </div>

        <h2 className="mt-3 text-lg font-semibold text-slate-900 line-clamp-2">{event.title}</h2>

        {event.venue && (
          <p className="mt-1 text-sm font-medium text-slate-700">
            {event.venue.name} · <span className="text-slate-500">{event.venue.city}</span>
          </p>
        )}

        <p className="mt-2 text-sm text-slate-600 line-clamp-3">{event.description}</p>
      </div>

      <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3">
        <span className="text-xs text-slate-500">
          {event.venue ? `Capacity ${event.venue.totalCapacity.toLocaleString()}` : 'Venue TBA'}
        </span>
        <Link
          href={`/events/${event.slug}`}
          className="text-sm font-semibold text-indigo-600 transition hover:text-indigo-700"
        >
          View details &rarr;
        </Link>
      </div>
    </article>
  );
}
