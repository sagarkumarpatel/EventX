'use client';

import { EventStatus } from '@eventx/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { SeatAvailabilityGrid } from '@/components/seat-availability-grid';
import { ApiClientError } from '@/lib/api-client';
import { fetchPublicEvent } from '@/lib/events-api';

function formatDuration(startsAt: string, endsAt: string): string {
  const diffMs = new Date(endsAt).getTime() - new Date(startsAt).getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return 'Duration TBA';
  }
  const totalMinutes = Math.round(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} mins`;
  if (minutes === 0) return `${hours} ${hours === 1 ? 'Hour' : 'Hours'}`;
  return `${hours}h ${minutes}m`;
}

export default function EventDetailsPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? '';
  const [copiedLink, setCopiedLink] = useState(false);
  const [expandedAbout, setExpandedAbout] = useState(false);

  const eventQuery = useQuery({
    queryKey: ['public-event', slug],
    queryFn: () => fetchPublicEvent(slug),
    enabled: slug.length > 0,
  });

  if (eventQuery.isLoading) {
    return (
      <main className="mx-auto max-w-6xl px-6 py-10">
        <div className="h-96 animate-pulse rounded-2xl border border-slate-200 bg-slate-100" />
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
            className="mt-5 inline-flex rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
          >
            Back to events
          </Link>
        </div>
      </main>
    );
  }

  const event = eventQuery.data;
  const startDate = new Date(event.startsAt);
  const formattedDate = startDate.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const formattedTime = startDate.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const durationLabel = formatDuration(event.startsAt, event.endsAt);
  const isLongDescription = event.description.length > 320;
  const visibleDescription =
    isLongDescription && !expandedAbout
      ? `${event.description.slice(0, 320).trimEnd()}...`
      : event.description;

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  };

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between gap-4">
        <Link
          href="/events"
          className="inline-flex text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          &larr; All events
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          {event.title}
        </h1>
        <button
          type="button"
          onClick={handleShare}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
        >
          <span>{copiedLink ? 'Link copied' : 'Share'}</span>
        </button>
      </div>

      <section className="grid gap-8 lg:grid-cols-[1fr_360px] lg:items-start">
        {/* Left: Hero Banner + Tags + About */}
        <div className="space-y-6">
          <div className="overflow-hidden rounded-2xl bg-slate-950 shadow-sm">
            {event.imageUrl ? (
              <img
                src={event.imageUrl}
                alt={event.title}
                className="aspect-[16/9] w-full object-cover"
              />
            ) : (
              <div className="flex aspect-[16/9] w-full flex-col justify-end bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-800 p-8 text-white">
                <span className="w-fit rounded bg-rose-600 px-2.5 py-1 text-xs font-bold uppercase tracking-wider">
                  {event.category}
                </span>
                <p className="mt-3 text-2xl font-bold sm:text-3xl">{event.title}</p>
                {event.venue && (
                  <p className="mt-1 text-sm text-slate-300">
                    {event.venue.name} · {event.venue.city}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-white">
              {event.category}
            </span>
            <span className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-white">
              {event.status}
            </span>
            {event.venue?.city && (
              <span className="rounded bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                {event.venue.city}
              </span>
            )}
          </div>

          <div className="border-t border-slate-200 pt-5">
            <h2 className="text-xl font-bold text-slate-900">About The Event</h2>
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-700">
              {visibleDescription}
            </p>
            {isLongDescription && (
              <button
                type="button"
                onClick={() => setExpandedAbout((prev) => !prev)}
                className="mt-2 text-xs font-semibold text-rose-600 hover:text-rose-700"
              >
                {expandedAbout ? 'Show Less' : 'Read More'}
              </button>
            )}
          </div>
        </div>

        {/* Right: Sticky BookMyShow-style Info Card */}
        <aside className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:sticky lg:top-6">
          <ul className="space-y-4 text-sm text-slate-700">
            <li className="flex items-start gap-3">
              <span className="mt-0.5 text-slate-500" aria-hidden="true">
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.8}
                    d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
              </span>
              <span className="font-medium text-slate-900">{formattedDate}</span>
            </li>

            <li className="flex items-start gap-3">
              <span className="mt-0.5 text-slate-500" aria-hidden="true">
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.8}
                    d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </span>
              <span>{formattedTime}</span>
            </li>

            <li className="flex items-start gap-3">
              <span className="mt-0.5 text-slate-500" aria-hidden="true">
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.8}
                    d="M12 6v6l4 2m5-2a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </span>
              <span>{durationLabel}</span>
            </li>

            <li className="flex items-start gap-3">
              <span className="mt-0.5 text-slate-500" aria-hidden="true">
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.8}
                    d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"
                  />
                </svg>
              </span>
              <span>{event.category}</span>
            </li>

            <li className="flex items-start gap-3">
              <span className="mt-0.5 text-slate-500" aria-hidden="true">
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.8}
                    d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.8}
                    d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
              </span>
              <span>
                {event.venue
                  ? `${event.venue.name}, ${event.venue.address}, ${event.venue.city}`
                  : 'Venue To Be Announced'}
              </span>
            </li>

            {event.venue && (
              <li className="flex items-start gap-3">
                <span className="mt-0.5 text-slate-500" aria-hidden="true">
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.8}
                      d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"
                    />
                  </svg>
                </span>
                <span>Capacity {event.venue.totalCapacity.toLocaleString()}</span>
              </li>
            )}
          </ul>

          <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Status</p>
              <p
                className={`text-sm font-bold ${
                  event.status === EventStatus.PUBLISHED ? 'text-emerald-600' : 'text-amber-700'
                }`}
              >
                {event.status === EventStatus.PUBLISHED ? 'Available' : event.status}
              </p>
            </div>

            {event.status === EventStatus.PUBLISHED ? (
              <a
                href="#seat-selection"
                className="rounded-lg bg-rose-500 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-600"
              >
                Book Now
              </a>
            ) : (
              <span className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-500">
                Unavailable
              </span>
            )}
          </div>
        </aside>
      </section>

      <section id="seat-selection" className="scroll-mt-6">
        {event.status === EventStatus.PUBLISHED ? (
          <SeatAvailabilityGrid eventId={event.id} mode="customer" skipAuthRefresh />
        ) : (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Seat inventory is unavailable because this event is currently{' '}
            <strong>{event.status}</strong>.
          </div>
        )}
      </section>
    </main>
  );
}
