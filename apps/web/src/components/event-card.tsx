import type { EventDto } from '@eventx/shared-types';
import Link from 'next/link';

export function EventCard({ event, bookingCount }: { event: EventDto; bookingCount?: number }) {
  const startDate = new Date(event.startsAt);
  const posterDate = startDate.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md">
      <Link
        href={`/events/${event.slug}`}
        className="relative block aspect-[3/4] w-full overflow-hidden bg-slate-900"
      >
        {event.imageUrl ? (
          <img
            src={event.imageUrl}
            alt={event.title}
            loading="lazy"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-800 p-4 text-white">
            <span className="inline-flex w-fit rounded bg-white/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-100">
              EventX Live
            </span>
            <div className="flex flex-1 items-center justify-center">
              <svg
                className="h-12 w-12 text-white/25"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z"
                />
              </svg>
            </div>
          </div>
        )}

        {bookingCount !== undefined && (
          <span className="absolute right-2.5 top-2.5 rounded bg-rose-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white shadow">
            {bookingCount > 0 ? `${bookingCount} booked` : 'Popular'}
          </span>
        )}

        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-3 pb-2.5 pt-8">
          <p className="text-xs font-semibold text-white">{posterDate}</p>
        </div>
      </Link>

      <div className="flex flex-1 flex-col justify-between p-3.5">
        <div>
          <h2 className="line-clamp-2 text-base font-bold leading-snug text-slate-900">
            <Link href={`/events/${event.slug}`} className="hover:text-rose-600">
              {event.title}
            </Link>
          </h2>

          {event.venue && (
            <p className="mt-1 line-clamp-1 text-xs font-medium text-slate-600">
              {event.venue.name} · <span className="text-slate-500">{event.venue.city}</span>
            </p>
          )}

          <p className="mt-0.5 text-xs text-slate-500">{event.category}</p>
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5">
          <span className="text-xs text-slate-500">
            {event.venue ? `Capacity ${event.venue.totalCapacity.toLocaleString()}` : 'Venue TBA'}
          </span>
          <Link
            href={`/events/${event.slug}`}
            className="text-xs font-semibold text-rose-600 transition hover:text-rose-700"
          >
            View details &rarr;
          </Link>
        </div>
      </div>
    </article>
  );
}
