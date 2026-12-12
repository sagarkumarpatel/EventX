'use client';

import { UserRole } from '@eventx/shared-types';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { ApiClientError } from '@/lib/api-client';
import { createEvent, createEventFormSchema, type CreateEventFormValues } from '@/lib/events-api';
import { uploadEventImageToCloudinary } from '@/lib/uploads-api';
import {
  addVenueSeats,
  createVenue,
  createVenueFormSchema,
  deleteVenue,
  fetchMyVenues,
  generateSeatBatch,
  quickAddSeatsFormSchema,
  type CreateVenueFormValues,
  type QuickAddSeatsFormValues,
} from '@/lib/venues-api';
import { useAuth } from '@/providers/auth-provider';

function formatApiError(err: unknown, fallback: string): string {
  if (!(err instanceof ApiClientError)) {
    return fallback;
  }
  if (err.details && err.details.length > 0) {
    const detailText = err.details
      .map((d) => (d.field ? `${d.field}: ${d.message}` : d.message))
      .join('; ');
    return `${err.message} (${detailText})`;
  }
  return err.message;
}

export default function OrganizerPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, status, isAuthenticated } = useAuth();
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [selectedVenueForSeats, setSelectedVenueForSeats] = useState<string>('');
  const [selectedImageFile, setSelectedImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  const canManage = isAuthenticated && user?.role === UserRole.ORGANIZER;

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
    mutationFn: async (values: CreateEventFormValues) => {
      let uploadedImageUrl: string | null = null;
      if (selectedImageFile) {
        uploadedImageUrl = await uploadEventImageToCloudinary(selectedImageFile);
      }

      return createEvent({
        venueId: values.venueId,
        title: values.title,
        category: values.category,
        description: values.description,
        imageUrl: uploadedImageUrl,
        startsAt: new Date(values.startsAtLocal).toISOString(),
        endsAt: new Date(values.endsAtLocal).toISOString(),
      });
    },
    onSuccess: (created) => {
      setFeedback({
        type: 'ok',
        text: `Draft event "${created.title}" created. Open My All Events to configure pricing, seats, and publish.`,
      });
      eventForm.reset();
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
      setSelectedImageFile(null);
      setImagePreviewUrl(null);
      setFileInputKey((k) => k + 1);
      void queryClient.invalidateQueries({ queryKey: ['organizer-events'] });
    },
    onError: (err) => {
      const text =
        err instanceof ApiClientError
          ? formatApiError(err, 'Failed to create event.')
          : err instanceof Error
            ? err.message
            : 'Failed to create event.';
      setFeedback({ type: 'err', text });
    },
  });

  const deleteVenueMutation = useMutation({
    mutationFn: deleteVenue,
    onSuccess: ({ deletedId }) => {
      setFeedback({ type: 'ok', text: 'Venue removed successfully.' });
      if (selectedVenueForSeats === deletedId) {
        setSelectedVenueForSeats('');
      }
      if (eventForm.getValues('venueId') === deletedId) {
        eventForm.setValue('venueId', '');
      }
      void queryClient.invalidateQueries({ queryKey: ['organizer-venues'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: formatApiError(err, 'Failed to delete venue.'),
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
            Your account role is <strong>{user?.role ?? 'GUEST'}</strong>. Only dedicated ORGANIZER
            accounts can create or manage venues and events. Administrators manage platform
            approvals, moderation, and analytics at /admin.
          </p>
        </div>
      </main>
    );
  }

  const venues = venuesQuery.data?.venues ?? [];

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Add Events</h1>
          <p className="mt-1 text-sm text-slate-600">
            Create your venues, configure seating layouts, and add new draft events.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/organizer/events"
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            My All Events
          </Link>
          <Link
            href="/organizer/revenue"
            className="rounded-lg bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            Revenue
          </Link>
        </div>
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
        <h2 className="text-lg font-semibold text-slate-900">My Venues ({venues.length})</h2>
        {venues.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">You have not created any venues yet.</p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100">
            {venues.map((v) => (
              <div
                key={v.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900">{v.name}</p>
                  <p className="text-xs text-slate-500">
                    {v.address}, {v.city} · {v.seatCount ?? 0}/{v.totalCapacity} seats configured
                  </p>
                </div>
                <button
                  type="button"
                  disabled={deleteVenueMutation.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Delete venue "${v.name}"? This is only allowed if no events exist at this venue.`,
                      )
                    ) {
                      deleteVenueMutation.mutate(v.id);
                    }
                  }}
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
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

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-slate-500">Starts At</label>
              <input
                type="datetime-local"
                {...eventForm.register('startsAtLocal')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {eventForm.formState.errors.startsAtLocal && (
                <p className="mt-1 text-xs text-rose-600">
                  {eventForm.formState.errors.startsAtLocal.message}
                </p>
              )}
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
          </div>

          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                  Event Poster Image (Optional)
                </label>
                <p className="text-xs text-slate-500">
                  Choose a JPG, PNG, or WebP file (up to 5 MB). It uploads automatically when you
                  click Create draft event.
                </p>
                <input
                  key={fileInputKey}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    if (imagePreviewUrl) {
                      URL.revokeObjectURL(imagePreviewUrl);
                    }
                    setSelectedImageFile(file);
                    setImagePreviewUrl(file ? URL.createObjectURL(file) : null);
                  }}
                  className="mt-1 block text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-indigo-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
                />
              </div>

              {selectedImageFile && (
                <button
                  type="button"
                  onClick={() => {
                    if (imagePreviewUrl) {
                      URL.revokeObjectURL(imagePreviewUrl);
                    }
                    setSelectedImageFile(null);
                    setImagePreviewUrl(null);
                    setFileInputKey((k) => k + 1);
                  }}
                  className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Remove image
                </button>
              )}
            </div>

            {imagePreviewUrl && selectedImageFile && (
              <div className="mt-3 flex items-center gap-3">
                <img
                  src={imagePreviewUrl}
                  alt="Selected event poster preview"
                  className="h-20 w-32 rounded-md border border-slate-200 object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-slate-800">{selectedImageFile.name}</p>
                  <p className="text-xs text-slate-500">
                    {(selectedImageFile.size / 1024).toFixed(0)} KB · Ready to upload on submit
                  </p>
                </div>
              </div>
            )}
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
    </main>
  );
}
