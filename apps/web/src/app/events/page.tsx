'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { EventCard } from '@/components/event-card';
import { fetchPopularEvents, fetchPublicEvents } from '@/lib/events-api';

const PAGE_LIMIT = 9;

export default function EventsPage() {
  const [searchInput, setSearchInput] = useState('');
  const [categoryInput, setCategoryInput] = useState('');
  const [cityInput, setCityInput] = useState('');

  const [appliedFilters, setAppliedFilters] = useState({
    q: '',
    category: '',
    city: '',
    page: 1,
  });

  const eventsQuery = useQuery({
    queryKey: ['public-events', appliedFilters],
    queryFn: () =>
      fetchPublicEvents({
        q: appliedFilters.q || undefined,
        category: appliedFilters.category || undefined,
        city: appliedFilters.city || undefined,
        page: appliedFilters.page,
        limit: PAGE_LIMIT,
      }),
  });

  const isDefaultBrowse =
    !appliedFilters.q &&
    !appliedFilters.category &&
    !appliedFilters.city &&
    appliedFilters.page === 1;

  const popularQuery = useQuery({
    queryKey: ['popular-events'],
    queryFn: () => fetchPopularEvents(3),
    enabled: isDefaultBrowse,
  });

  const popularEvents = popularQuery.data ?? [];

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setAppliedFilters({
      q: searchInput.trim(),
      category: categoryInput.trim(),
      city: cityInput.trim(),
      page: 1,
    });
  }

  function handleReset() {
    setSearchInput('');
    setCategoryInput('');
    setCityInput('');
    setAppliedFilters({ q: '', category: '', city: '', page: 1 });
  }

  const events = eventsQuery.data?.events ?? [];
  const meta = eventsQuery.data?.meta;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Discover Events</h1>
        <p className="text-sm text-slate-600">
          Browse upcoming concerts, conferences, and live experiences.
        </p>
      </header>

      <form
        onSubmit={handleSearch}
        className="mt-6 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-4"
      >
        <input
          type="text"
          placeholder="Search title, venue..."
          aria-label="Search events"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
        />
        <input
          type="text"
          placeholder="Category (e.g. Concert)"
          aria-label="Filter by category"
          value={categoryInput}
          onChange={(e) => setCategoryInput(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
        />
        <input
          type="text"
          placeholder="City (e.g. Bengaluru)"
          aria-label="Filter by city"
          value={cityInput}
          onChange={(e) => setCityInput(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
        />
        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            Search
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Reset
          </button>
        </div>
      </form>

      <section className="mt-8">
        {isDefaultBrowse && popularEvents.length > 0 && (
          <div className="mb-10">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-semibold text-slate-900">Popular Events</h2>
              <span className="text-xs font-medium text-slate-500">Ranked by active demand</span>
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {popularEvents.map((event) => (
                <EventCard key={event.id} event={event} bookingCount={event.bookingCount} />
              ))}
            </div>
          </div>
        )}

        {eventsQuery.isLoading ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-52 animate-pulse rounded-xl border border-slate-200 bg-slate-100"
              />
            ))}
          </div>
        ) : eventsQuery.isError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
            Unable to load events right now. Please make sure the backend API is running.
          </div>
        ) : events.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
            <h2 className="text-lg font-semibold text-slate-900">No events found</h2>
            <p className="mt-1 text-sm text-slate-600">
              Try adjusting your search filters or check back once organizers publish new events.
            </p>
          </div>
        ) : (
          <>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {events.map((event) => (
                <EventCard key={event.id} event={event} />
              ))}
            </div>

            {meta && meta.totalPages > 1 && (
              <div className="mt-8 flex items-center justify-between border-t border-slate-200 pt-4 text-sm">
                <span className="text-slate-600">
                  Page {meta.page} of {meta.totalPages} ({meta.totalItems} events)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={meta.page <= 1}
                    onClick={() =>
                      setAppliedFilters((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))
                    }
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={meta.page >= meta.totalPages}
                    onClick={() =>
                      setAppliedFilters((prev) => ({
                        ...prev,
                        page: Math.min(meta.totalPages, prev.page + 1),
                      }))
                    }
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
