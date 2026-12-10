'use client';

import { EventStatus } from '@eventx/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { SeatAvailabilityGrid } from '@/components/seat-availability-grid';
import { ApiClientError } from '@/lib/api-client';
import { fetchPublicEvent } from '@/lib/events-api';

export default function EventDetailsPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? '';

  const eventQuery = useQuery({
    queryKey: ['public-event', slug],
    queryFn: () => fetchPublicEvent(slug),
    enabled: slug.length > 0,
  });

  if (eventQuery.isLoading) {
    return (
      <main className="mx-auto max-w-4xl px-6 py-12">
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
      </main>
    );
  }

  if (eventQuery.isError || !eventQuery.data) {
    const isNotFound =
      eventQuery.error instanceof ApiClientError && eventQuery.error.statusCode === 404;

    return (
      <main className="mx-auto max-w-4xl px-6 py-12">
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="text-xl font-bold text-slate-900">
            {isNotFound ? 'Event not found' : 'Unable to load event'}
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            {isNotFound
              ? 'This event may be unpublished, cancelled, or no longer available.'
              : 'Please make sure the backend API is running and try again.'}
          </p>
          <Link
            href="/events"
            className="mt-5 inline-flex rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Back to events
          </Link>
        </div>
      </main>
    );
  }

  const event = eventQuery.data;

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-10">
      <Link
        href="/events"
        className="inline-flex text-sm font-medium text-indigo-600 hover:text-indigo-700"
      >
        &larr; All events
      </Link>

      <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {event.imageUrl && (
          <img
            src={event.imageUrl}
            alt={event.title}
            loading="lazy"
            className="h-64 w-full object-cover"
          />
        )}

        <div className="space-y-6 p-6 sm:p-8">
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              {event.category}
            </span>
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
              {event.status}
            </span>
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-slate-900">{event.title}</h1>

          <div className="grid gap-4 rounded-xl border border-slate-100 bg-slate-50 p-4 text-sm sm:grid-cols-2">
            <div>
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Schedule
              </div>
              <p className="mt-1 font-medium text-slate-800">
                Starts: {new Date(event.startsAt).toLocaleString()}
              </p>
              <p className="text-slate-600">Ends: {new Date(event.endsAt).toLocaleString()}</p>
            </div>

            {event.venue && (
              <div>
                <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Venue
                </div>
                <p className="mt-1 font-medium text-slate-800">{event.venue.name}</p>
                <p className="text-slate-600">
                  {event.venue.address}, {event.venue.city}
                </p>
              </div>
            )}
          </div>

          <div>
            <h2 className="text-lg font-semibold text-slate-900">About this event</h2>
            <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700">
              {event.description}
            </p>
          </div>

          {event.status === EventStatus.PUBLISHED ? (
            <SeatAvailabilityGrid eventId={event.id} mode="customer" skipAuthRefresh />
          ) : (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Seat inventory is unavailable because this event is currently{' '}
              <strong>{event.status}</strong>.
            </div>
          )}
        </div>
      </article>
    </main>
  );
}
