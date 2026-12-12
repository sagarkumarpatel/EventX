'use client';

import { UserRole } from '@eventx/shared-types';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { ApiClientError } from '@/lib/api-client';
import {
  changePasswordFormSchema,
  updateCurrentUser,
  updateNameFormSchema,
  type ChangePasswordFormValues,
  type UpdateNameFormValues,
} from '@/lib/auth-api';
import { useAuth } from '@/providers/auth-provider';

export default function ProfilePage() {
  const router = useRouter();
  const { user, status, isAuthenticated, refreshProfile } = useAuth();
  const [nameFeedback, setNameFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const nameForm = useForm<UpdateNameFormValues>({
    resolver: zodResolver(updateNameFormSchema),
    defaultValues: { fullName: '' },
  });

  const passwordForm = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  useEffect(() => {
    if (user) {
      nameForm.reset({ fullName: user.fullName });
    }
  }, [user, nameForm]);

  async function onUpdateName(values: UpdateNameFormValues) {
    setNameFeedback(null);
    try {
      await updateCurrentUser({ fullName: values.fullName });
      await refreshProfile();
      setNameFeedback({ type: 'ok', text: 'Profile name updated.' });
    } catch (err) {
      const text = err instanceof ApiClientError ? err.message : 'Failed to update profile.';
      setNameFeedback({ type: 'err', text });
    }
  }

  async function onChangePassword(values: ChangePasswordFormValues) {
    setPasswordFeedback(null);
    try {
      await updateCurrentUser(values);
      passwordForm.reset();
      setPasswordFeedback({ type: 'ok', text: 'Password updated successfully.' });
    } catch (err) {
      const text = err instanceof ApiClientError ? err.message : 'Failed to change password.';
      setPasswordFeedback({ type: 'err', text });
    }
  }

  if (status === 'loading' || !isAuthenticated || !user) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-65px)] max-w-3xl items-center justify-center px-6">
        <p className="text-sm text-slate-600">Loading your profile...</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Account Profile</h1>
            <p className="text-sm text-slate-600">{user.email}</p>
          </div>
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            {user.role}
          </span>
        </div>
        <dl className="mt-4 grid gap-3 border-t border-slate-100 pt-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-slate-500">User ID</dt>
            <dd className="font-mono text-xs text-slate-800">{user.id}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Member Since</dt>
            <dd className="text-slate-800">{new Date(user.createdAt).toLocaleDateString()}</dd>
          </div>
        </dl>
      </section>

      {user.role === UserRole.CUSTOMER && (
        <section className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Want to Host Events on EventX?
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Apply for Organizer verification with your company details to create venues, set
                seating layouts, and sell tickets.
              </p>
            </div>
            <Link
              href="/become-organizer"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
            >
              Become an Organizer
            </Link>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">Display Name</h2>
        {nameFeedback && (
          <p
            className={`mt-3 rounded-lg px-3 py-2 text-sm ${
              nameFeedback.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800'
                : 'bg-rose-50 text-rose-800'
            }`}
          >
            {nameFeedback.text}
          </p>
        )}
        <form
          onSubmit={(e) => void nameForm.handleSubmit(onUpdateName)(e)}
          className="mt-4 flex flex-col gap-3 sm:flex-row"
        >
          <div className="flex-1">
            <input
              type="text"
              aria-label="Full name"
              {...nameForm.register('fullName')}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
            {nameForm.formState.errors.fullName && (
              <p className="mt-1 text-xs text-rose-600">
                {nameForm.formState.errors.fullName.message}
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={nameForm.formState.isSubmitting}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            {nameForm.formState.isSubmitting ? 'Saving...' : 'Save name'}
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">Change Password</h2>
        {passwordFeedback && (
          <p
            className={`mt-3 rounded-lg px-3 py-2 text-sm ${
              passwordFeedback.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800'
                : 'bg-rose-50 text-rose-800'
            }`}
          >
            {passwordFeedback.text}
          </p>
        )}
        <form
          onSubmit={(e) => void passwordForm.handleSubmit(onChangePassword)(e)}
          className="mt-4 space-y-4"
        >
          <div>
            <label htmlFor="currentPassword" className="block text-sm font-medium text-slate-700">
              Current password
            </label>
            <input
              id="currentPassword"
              type="password"
              autoComplete="current-password"
              {...passwordForm.register('currentPassword')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
            {passwordForm.formState.errors.currentPassword && (
              <p className="mt-1 text-xs text-rose-600">
                {passwordForm.formState.errors.currentPassword.message}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="newPassword" className="block text-sm font-medium text-slate-700">
              New password
            </label>
            <input
              id="newPassword"
              type="password"
              autoComplete="new-password"
              {...passwordForm.register('newPassword')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
            {passwordForm.formState.errors.newPassword && (
              <p className="mt-1 text-xs text-rose-600">
                {passwordForm.formState.errors.newPassword.message}
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={passwordForm.formState.isSubmitting}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
          >
            {passwordForm.formState.isSubmitting ? 'Updating...' : 'Update password'}
          </button>
        </form>
      </section>
    </main>
  );
}
