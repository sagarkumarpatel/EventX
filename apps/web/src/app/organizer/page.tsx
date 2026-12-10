'use client';

import { EventStatus, UserRole } from '@eventx/shared-types';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { OrganizerInventoryPanel } from '@/components/organizer-inventory-panel';
import { ApiClientError } from '@/lib/api-client';
import {
  cancelEvent,
  createEvent,
  createEventFormSchema,
  fetchMyEvents,
  publishEvent,
  type CreateEventFormValues,
} from '@/lib/events-api';
import {
  addVenueSeats,
  createVenue,
  createVenueFormSchema,
  fetchMyVenues,
  generateSeatBatch,
  quickAddSeatsFormSchema,
  type CreateVenueFormValues,
  type QuickAddSeatsFormValues,
} from '@/lib/venues-api';
import { useAuth } from '@/providers/auth-provider';

export default function OrganizerPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, status, isAuthenticated } = useAuth();
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [selectedVenueForSeats, setSelectedVenueForSeats] = useState<string>('');
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);

  const canManage =
    isAuthenticated && (user?.role === UserRole.ORGANIZER || user?.role === UserRole.ADMIN);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const venuesQuery = useQuery({
    queryKey: ['organizer-venues'],
    queryFn: () => fetchMyVenues({ limit: 50 }),
    enabled: canManage,
  });

  const eventsQuery = useQuery({
    queryKey: ['organizer-events'],
    queryFn: () => fetchMyEvents({ limit: 50 }),
    enabled: canManage,
  });

  const venueForm = useForm<CreateVenueFormValues>({
    resolver: zodResolver(createVenueFormSchema),
    defaultValues: { name: '', city: '', address: '', totalCapacity: 100 },
  });

  const seatsForm = useForm<QuickAddSeatsFormValues>({
    resolver: zodResolver(quickAddSeatsFormSchema),
    defaultValues: { section: 'Main', rowLabel: 'A', seatCount: 10, seatCategory: 'STANDARD' },
  });

  const eventForm = useForm<CreateEventFormValues>({
    resolver: zodResolver(createEventFormSchema),
    defaultValues: {
      venueId: '',
      title: '',
      category: '',
      description: '',
      imageUrl: '',
      startsAtLocal: '',
      endsAtLocal: '',
    },
  });

  const createVenueMutation = useMutation({
    mutationFn: createVenue,
    onSuccess: (created) => {
      setFeedback({ type: 'ok', text: `Venue "${created.name}" created.` });
      venueForm.reset();
      void queryClient.invalidateQueries({ queryKey: ['organizer-venues'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to create venue.',
      });
    },
  });

  const addSeatsMutation = useMutation({
    mutationFn: ({ venueId, values }: { venueId: string; values: QuickAddSeatsFormValues }) =>
      addVenueSeats(venueId, generateSeatBatch(values)),
    onSuccess: (res) => {
      setFeedback({ type: 'ok', text: `Added ${res.addedCount} physical seat(s) to venue.` });
      void queryClient.invalidateQueries({ queryKey: ['organizer-venues'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to add seats.',
      });
    },
  });

  const createEventMutation = useMutation({
    mutationFn: (values: CreateEventFormValues) =>
      createEvent({
        venueId: values.venueId,
        title: values.title,
        category: values.category,
        description: values.description,
        imageUrl: values.imageUrl ? values.imageUrl : null,
        startsAt: new Date(values.startsAtLocal).toISOString(),
        endsAt: new Date(values.endsAtLocal).toISOString(),
      }),
    onSuccess: (created) => {
      setFeedback({ type: 'ok', text: `Draft event "${created.title}" created.` });
      eventForm.reset();
      void queryClient.invalidateQueries({ queryKey: ['organizer-events'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to create event.',
      });
    },
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) => publishEvent(id),
    onSuccess: (published) => {
      setFeedback({ type: 'ok', text: `Event "${published.title}" is now PUBLISHED.` });
      void queryClient.invalidateQueries({ queryKey: ['organizer-events'] });
      void queryClient.invalidateQueries({ queryKey: ['public-events'] });
      void queryClient.invalidateQueries({ queryKey: ['event-seats', published.id] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to publish event.',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: cancelEvent,
    onSuccess: (cancelled) => {
      setFeedback({ type: 'ok', text: `Event "${cancelled.title}" was cancelled.` });
      void queryClient.invalidateQueries({ queryKey: ['organizer-events'] });
      void queryClient.invalidateQueries({ queryKey: ['public-events'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to cancel event.',
      });
    },
  });

  if (status === 'loading') {
    return (
      <main className="mx-auto max-w-5xl px-6 py-12">
        <p className="text-sm text-slate-600">Loading organizer workspace...</p>
      </main>
    );
  }

  if (!canManage) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-12">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
          <h1 className="text-lg font-bold">Organizer Access Required</h1>
          <p className="mt-1 text-sm">
            Your account role is <strong>{user?.role ?? 'GUEST'}</strong>. Only ORGANIZER or ADMIN
            accounts can manage venues and events.
          </p>
        </div>
      </main>
    );
  }

  const venues = venuesQuery.data?.venues ?? [];
  const events = eventsQuery.data?.events ?? [];

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-6 py-10">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Organizer Workspace</h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage your venues, physical seating layouts, and event publishing lifecycle.
        </p>
      </header>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Create Venue</h2>
          <form
            onSubmit={(e) => void venueForm.handleSubmit((v) => createVenueMutation.mutate(v))(e)}
            className="mt-4 space-y-3"
          >
            <div>
              <input
                type="text"
                placeholder="Venue name"
                {...venueForm.register('name')}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {venueForm.formState.errors.name && (
                <p className="mt-1 text-xs text-rose-600">
                  {venueForm.formState.errors.name.message}
                </p>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <input
                  type="text"
                  placeholder="City"
                  {...venueForm.register('city')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                {venueForm.formState.errors.city && (
                  <p className="mt-1 text-xs text-rose-600">
                    {venueForm.formState.errors.city.message}
                  </p>
                )}
              </div>
              <div>
                <input
                  type="number"
                  placeholder="Capacity"
                  {...venueForm.register('totalCapacity')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                {venueForm.formState.errors.totalCapacity && (
                  <p className="mt-1 text-xs text-rose-600">
                    {venueForm.formState.errors.totalCapacity.message}
                  </p>
                )}
              </div>
            </div>
            <div>
              <input
                type="text"
                placeholder="Street address"
                {...venueForm.register('address')}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {venueForm.formState.errors.address && (
                <p className="mt-1 text-xs text-rose-600">
                  {venueForm.formState.errors.address.message}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={createVenueMutation.isPending}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {createVenueMutation.isPending ? 'Creating...' : 'Create venue'}
            </button>
          </form>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Add Venue Seats (Batch)</h2>
          <form
            onSubmit={(e) =>
              void seatsForm.handleSubmit((values) => {
                if (!selectedVenueForSeats) {
                  setFeedback({ type: 'err', text: 'Select a venue first.' });
                  return;
                }
                addSeatsMutation.mutate({ venueId: selectedVenueForSeats, values });
              })(e)
            }
            className="mt-4 space-y-3"
          >
            <select
              aria-label="Select venue for seats"
              value={selectedVenueForSeats}
              onChange={(e) => setSelectedVenueForSeats(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Select venue...</option>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.seatCount ?? 0}/{v.totalCapacity} seats)
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Section"
                {...seatsForm.register('section')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="Row (e.g. A)"
                {...seatsForm.register('rowLabel')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                placeholder="Seat count"
                {...seatsForm.register('seatCount')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="Category (VIP/STANDARD)"
                {...seatsForm.register('seatCategory')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={addSeatsMutation.isPending}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {addSeatsMutation.isPending ? 'Adding seats...' : 'Add seats'}
            </button>
          </form>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">Create Draft Event</h2>
        <form
          onSubmit={(e) => void eventForm.handleSubmit((v) => createEventMutation.mutate(v))(e)}
          className="mt-4 space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <select
                aria-label="Venue"
                {...eventForm.register('venueId')}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Select venue...</option>
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {v.city}
                  </option>
                ))}
              </select>
              {eventForm.formState.errors.venueId && (
                <p className="mt-1 text-xs text-rose-600">
                  {eventForm.formState.errors.venueId.message}
                </p>
              )}
            </div>
            <div>
              <input
                type="text"
                placeholder="Event title"
                {...eventForm.register('title')}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {eventForm.formState.errors.title && (
                <p className="mt-1 text-xs text-rose-600">
                  {eventForm.formState.errors.title.message}
                </p>
              )}
            </div>
            <div>
              <input
                type="text"
                placeholder="Category (e.g. Concert)"
                {...eventForm.register('category')}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {eventForm.formState.errors.category && (
                <p className="mt-1 text-xs text-rose-600">
                  {eventForm.formState.errors.category.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-slate-500">Starts At</label>
              <input
                type="datetime-local"
                {...eventForm.register('startsAtLocal')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500">Ends At</label>
              <input
                type="datetime-local"
                {...eventForm.register('endsAtLocal')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {eventForm.formState.errors.endsAtLocal && (
                <p className="mt-1 text-xs text-rose-600">
                  {eventForm.formState.errors.endsAtLocal.message}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-500">Cover Image URL (optional)</label>
              <input
                type="url"
                placeholder="https://..."
                {...eventForm.register('imageUrl')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <textarea
              rows={3}
              placeholder="Event description (at least 10 characters)"
              {...eventForm.register('description')}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {eventForm.formState.errors.description && (
              <p className="mt-1 text-xs text-rose-600">
                {eventForm.formState.errors.description.message}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={createEventMutation.isPending}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {createEventMutation.isPending ? 'Saving draft...' : 'Create draft event'}
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">My Events ({events.length})</h2>
        {events.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">You have not created any events yet.</p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {events.map((evt) => {
              const isExpanded = expandedEventId === evt.id;
              return (
                <div key={evt.id} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">{evt.title}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                            evt.status === EventStatus.PUBLISHED
                              ? 'bg-emerald-50 text-emerald-700'
                              : evt.status === EventStatus.CANCELLED
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {evt.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {evt.venue?.name} ({evt.venue?.city}) ·{' '}
                        {new Date(evt.startsAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEventId((current) => (current === evt.id ? null : evt.id))
                        }
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {isExpanded ? 'Hide pricing & seats' : 'Pricing & seats'}
                      </button>

                      {evt.status === EventStatus.DRAFT && (
                        <button
                          type="button"
                          onClick={() => publishMutation.mutate(evt.id)}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Publish
                        </button>
                      )}
                      {evt.status !== EventStatus.CANCELLED && (
                        <button
                          type="button"
                          onClick={() => cancelMutation.mutate(evt.id)}
                          className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && <OrganizerInventoryPanel event={evt} onFeedback={setFeedback} />}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
