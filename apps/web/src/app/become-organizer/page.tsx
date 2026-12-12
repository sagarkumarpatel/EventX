'use client';

import { OrganizerApplicationStatus, UserRole } from '@eventx/shared-types';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { ApiClientError } from '@/lib/api-client';
import {
  fetchMyOrganizerApplications,
  organizerApplicationFormSchema,
  submitOrganizerApplication,
  type OrganizerApplicationFormValues,
} from '@/lib/organizer-applications-api';
import { useAuth } from '@/providers/auth-provider';

export default function BecomeOrganizerPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, status, isAuthenticated, refreshProfile } = useAuth();
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [activatingSession, setActivatingSession] = useState(false);

  const isCustomer = isAuthenticated && user?.role === UserRole.CUSTOMER;

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const myAppsQuery = useQuery({
    queryKey: ['my-organizer-applications'],
    queryFn: fetchMyOrganizerApplications,
    enabled: isAuthenticated,
  });

  const latestApplication = myAppsQuery.data?.[0] ?? null;

  const form = useForm<OrganizerApplicationFormValues>({
    resolver: zodResolver(organizerApplicationFormSchema),
    defaultValues: {
      organizationName: '',
      businessEmail: user?.email ?? '',
      contactPhone: '',
      city: '',
      websiteUrl: '',
      taxOrBusinessId: '',
      eventCategory: 'Music',
      description: '',
    },
  });

  useEffect(() => {
    if (user?.email && !form.getValues('businessEmail')) {
      form.setValue('businessEmail', user.email);
    }
  }, [user, form]);

  const submitMutation = useMutation({
    mutationFn: (values: OrganizerApplicationFormValues) =>
      submitOrganizerApplication({
        organizationName: values.organizationName,
        businessEmail: values.businessEmail,
        contactPhone: values.contactPhone,
        city: values.city,
        websiteUrl: values.websiteUrl || undefined,
        taxOrBusinessId: values.taxOrBusinessId || undefined,
        eventCategory: values.eventCategory,
        description: values.description,
      }),
    onSuccess: () => {
      setFeedback({
        type: 'ok',
        text: 'Application submitted! A platform administrator will verify your details shortly.',
      });
      form.reset();
      void queryClient.invalidateQueries({ queryKey: ['my-organizer-applications'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text:
          err instanceof ApiClientError ? err.message : 'Unable to submit organizer application.',
      });
    },
  });

  async function handleActivateOrganizerAccess() {
    setActivatingSession(true);
    try {
      const updated = await refreshProfile();
      if (updated && (updated.role === UserRole.ORGANIZER || updated.role === UserRole.ADMIN)) {
        router.push('/organizer');
      }
    } finally {
      setActivatingSession(false);
    }
  }

  if (status === 'loading' || !isAuthenticated || !user) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-65px)] max-w-3xl items-center justify-center px-6">
        <p className="text-sm text-slate-600">Loading organizer onboarding...</p>
      </main>
    );
  }

  if (!isCustomer) {
    const isAdminUser = user.role === UserRole.ADMIN;
    return (
      <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
          <h1 className="text-2xl font-bold text-slate-900">
            {isAdminUser ? 'Administrator Account' : 'Organizer Access Active'}
          </h1>
          <p className="mt-2 text-sm text-slate-700">
            {isAdminUser
              ? 'Administrator accounts manage platform oversight, onboarding approvals, and analytics at /admin. Only dedicated ORGANIZER accounts host and publish events.'
              : 'Your account already holds ORGANIZER permissions. You can create venues, set ticket pricing, and publish events now.'}
          </p>
          <div className="mt-4">
            <Link
              href={isAdminUser ? '/admin' : '/organizer'}
              className="inline-flex rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              {isAdminUser ? 'Go to Admin Dashboard' : 'Go to Organizer Dashboard'}
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const canSubmitForm =
    !myAppsQuery.isLoading &&
    latestApplication?.status !== OrganizerApplicationStatus.PENDING &&
    latestApplication?.status !== OrganizerApplicationStatus.APPROVED;

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
      <header className="space-y-2">
        <span className="inline-flex rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
          EventX Partner Onboarding
        </span>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          Host Your Shows on EventX
        </h1>
        <p className="text-sm text-slate-600">
          Submit your organization and business verification details. Once an EventX Administrator
          reviews and approves your request, your account upgrades to Organizer status.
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

      {latestApplication?.status === OrganizerApplicationStatus.PENDING && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-slate-900">Application Under Review</h2>
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
              PENDING
            </span>
          </div>
          <p className="mt-2 text-sm text-slate-700">
            Submitted on {new Date(latestApplication.createdAt).toLocaleString()}. You will receive
            a notification once an administrator completes verification.
          </p>
          <dl className="mt-4 grid gap-3 border-t border-amber-200/80 pt-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium text-slate-500">Organization</dt>
              <dd className="font-medium text-slate-900">{latestApplication.organizationName}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">City &amp; Category</dt>
              <dd className="text-slate-800">
                {latestApplication.city} · {latestApplication.eventCategory}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Business Email</dt>
              <dd className="text-slate-800">{latestApplication.businessEmail}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Contact Phone</dt>
              <dd className="text-slate-800">{latestApplication.contactPhone}</dd>
            </div>
          </dl>
        </section>
      )}

      {latestApplication?.status === OrganizerApplicationStatus.APPROVED && (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Your Organizer Application Was Approved!
          </h2>
          <p className="mt-1 text-sm text-slate-700">
            Organization <span className="font-semibold">{latestApplication.organizationName}</span>{' '}
            has been verified. Refresh your active session to unlock the Organizer dashboard.
          </p>
          <button
            type="button"
            disabled={activatingSession}
            onClick={() => void handleActivateOrganizerAccess()}
            className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {activatingSession ? 'Activating...' : 'Activate Organizer Access'}
          </button>
        </section>
      )}

      {latestApplication?.status === OrganizerApplicationStatus.REJECTED && (
        <section className="rounded-2xl border border-rose-200 bg-rose-50 p-5">
          <h2 className="text-base font-semibold text-rose-900">
            Previous Application Not Approved
          </h2>
          <p className="mt-1 text-sm text-rose-800">
            Reason: {latestApplication.reviewNote || 'Additional verification details required.'}
          </p>
          <p className="mt-1 text-xs text-rose-700">
            You can update your organization details and submit a revised request below.
          </p>
        </section>
      )}

      {canSubmitForm && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">
            Organizer Verification Application
          </h2>
          <form
            onSubmit={(e) => void form.handleSubmit((values) => submitMutation.mutate(values))(e)}
            className="mt-5 grid gap-4 sm:grid-cols-2"
          >
            <div>
              <label
                htmlFor="organizationName"
                className="block text-sm font-medium text-slate-700"
              >
                Organization / Brand Name
              </label>
              <input
                id="organizationName"
                type="text"
                placeholder="e.g. Sunburn Live Pvt Ltd"
                {...form.register('organizationName')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              {form.formState.errors.organizationName && (
                <p className="mt-1 text-xs text-rose-600">
                  {form.formState.errors.organizationName.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="businessEmail" className="block text-sm font-medium text-slate-700">
                Business Email
              </label>
              <input
                id="businessEmail"
                type="email"
                placeholder="partners@company.com"
                {...form.register('businessEmail')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              {form.formState.errors.businessEmail && (
                <p className="mt-1 text-xs text-rose-600">
                  {form.formState.errors.businessEmail.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="contactPhone" className="block text-sm font-medium text-slate-700">
                Contact Phone
              </label>
              <input
                id="contactPhone"
                type="text"
                placeholder="+91 9876543210"
                {...form.register('contactPhone')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              {form.formState.errors.contactPhone && (
                <p className="mt-1 text-xs text-rose-600">
                  {form.formState.errors.contactPhone.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="city" className="block text-sm font-medium text-slate-700">
                Primary City
              </label>
              <input
                id="city"
                type="text"
                placeholder="Mumbai"
                {...form.register('city')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              {form.formState.errors.city && (
                <p className="mt-1 text-xs text-rose-600">{form.formState.errors.city.message}</p>
              )}
            </div>

            <div>
              <label htmlFor="eventCategory" className="block text-sm font-medium text-slate-700">
                Primary Event Category
              </label>
              <input
                id="eventCategory"
                type="text"
                placeholder="Music, Comedy, Conference..."
                {...form.register('eventCategory')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              {form.formState.errors.eventCategory && (
                <p className="mt-1 text-xs text-rose-600">
                  {form.formState.errors.eventCategory.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="taxOrBusinessId" className="block text-sm font-medium text-slate-700">
                GSTIN / EIN / Business ID (Optional)
              </label>
              <input
                id="taxOrBusinessId"
                type="text"
                placeholder="27AABCH1234F1Z5"
                {...form.register('taxOrBusinessId')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="websiteUrl" className="block text-sm font-medium text-slate-700">
                Website or Social Page URL (Optional)
              </label>
              <input
                id="websiteUrl"
                type="url"
                placeholder="https://yourcompany.com"
                {...form.register('websiteUrl')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              {form.formState.errors.websiteUrl && (
                <p className="mt-1 text-xs text-rose-600">
                  {form.formState.errors.websiteUrl.message}
                </p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="description" className="block text-sm font-medium text-slate-700">
                Tell us about the events you host
              </label>
              <textarea
                id="description"
                rows={4}
                placeholder="Describe your organization, past shows, typical venue capacities, and upcoming events..."
                {...form.register('description')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              {form.formState.errors.description && (
                <p className="mt-1 text-xs text-rose-600">
                  {form.formState.errors.description.message}
                </p>
              )}
            </div>

            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={submitMutation.isPending}
                className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
              >
                {submitMutation.isPending ? 'Submitting...' : 'Submit Organizer Application'}
              </button>
            </div>
          </form>
        </section>
      )}

      {(myAppsQuery.data?.length ?? 0) > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Your Application History</h2>
          <div className="mt-3 space-y-3">
            {(myAppsQuery.data ?? []).map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-4 py-3 text-sm"
              >
                <div>
                  <p className="font-medium text-slate-900">
                    {item.organizationName} ({item.city})
                  </p>
                  <p className="text-xs text-slate-500">
                    Submitted {new Date(item.createdAt).toLocaleString()}
                    {item.reviewNote ? ` · Note: ${item.reviewNote}` : ''}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    item.status === OrganizerApplicationStatus.APPROVED
                      ? 'bg-emerald-50 text-emerald-700'
                      : item.status === OrganizerApplicationStatus.REJECTED
                        ? 'bg-rose-50 text-rose-700'
                        : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
