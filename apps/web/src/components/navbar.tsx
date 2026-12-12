'use client';

import { OrganizerApplicationStatus, UserRole } from '@eventx/shared-types';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { fetchAdminOrganizerApplications } from '@/lib/organizer-applications-api';
import { useAuth } from '@/providers/auth-provider';

export function Navbar() {
  const router = useRouter();
  const { user, status, isAuthenticated, logout } = useAuth();
  const canOrganize = isAuthenticated && user?.role === UserRole.ORGANIZER;
  const isAdmin = isAuthenticated && user?.role === UserRole.ADMIN;
  const [pendingRequests, setPendingRequests] = useState(0);

  useEffect(() => {
    if (!isAdmin) {
      setPendingRequests(0);
      return;
    }

    let cancelled = false;
    async function loadPendingCount() {
      try {
        const res = await fetchAdminOrganizerApplications({
          status: OrganizerApplicationStatus.PENDING,
          page: 1,
          limit: 1,
        });
        if (!cancelled) {
          setPendingRequests(res.meta?.totalItems ?? res.applications.length);
        }
      } catch {
        // Ignore transient nav badge poll failures
      }
    }

    void loadPendingCount();
    const timer = setInterval(() => void loadPendingCount(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isAdmin]);

  async function handleLogout() {
    await logout();
    router.push('/login');
  }

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-3.5">
        <div className="flex items-center gap-6">
          <Link href="/" className="text-lg font-bold tracking-tight text-slate-900">
            Event<span className="text-indigo-600">X</span>
          </Link>
          <nav className="flex items-center gap-4 text-sm font-medium text-slate-600">
            <Link href="/events" className="transition hover:text-slate-900">
              Events
            </Link>
            {isAuthenticated && (
              <>
                {!isAdmin && (
                  <Link href="/bookings" className="transition hover:text-slate-900">
                    My Bookings
                  </Link>
                )}
                <Link href="/payments" className="transition hover:text-slate-900">
                  Payments
                </Link>
                <Link href="/notifications" className="transition hover:text-slate-900">
                  Notifications
                </Link>
              </>
            )}
            {isAuthenticated && user?.role === UserRole.CUSTOMER && (
              <Link
                href="/become-organizer"
                className="font-medium text-indigo-600 transition hover:text-indigo-700"
              >
                Become Organizer
              </Link>
            )}
            {canOrganize && (
              <>
                <Link href="/organizer" className="transition hover:text-slate-900">
                  Add Events
                </Link>
                <Link href="/organizer/events" className="transition hover:text-slate-900">
                  My All Events
                </Link>
                <Link href="/organizer/revenue" className="transition hover:text-slate-900">
                  Revenue
                </Link>
              </>
            )}
            {isAdmin && (
              <span className="inline-flex items-center gap-1">
                <Link
                  href="/admin"
                  className="font-semibold text-indigo-600 transition hover:text-indigo-700"
                >
                  Admin
                </Link>
                {pendingRequests > 0 && (
                  <span
                    title={`${pendingRequests} pending organizer onboarding request(s)`}
                    className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800"
                  >
                    {pendingRequests}
                  </span>
                )}
              </span>
            )}
            {isAuthenticated && (
              <Link href="/profile" className="transition hover:text-slate-900">
                Profile
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {status === 'loading' ? (
            <span className="text-xs text-slate-400">Checking session...</span>
          ) : isAuthenticated && user ? (
            <>
              <div className="hidden items-center gap-2 sm:flex">
                <span className="text-sm font-medium text-slate-700">{user.fullName}</span>
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                  {user.role}
                </span>
              </div>
              <Link
                href="/profile"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
              >
                Account
              </Link>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-slate-800"
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-indigo-700"
              >
                Create account
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
