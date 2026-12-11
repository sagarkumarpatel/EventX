'use client';

import { UserRole } from '@eventx/shared-types';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/providers/auth-provider';

export function Navbar() {
  const router = useRouter();
  const { user, status, isAuthenticated, logout } = useAuth();
  const canOrganize =
    isAuthenticated && (user?.role === UserRole.ORGANIZER || user?.role === UserRole.ADMIN);
  const isAdmin = isAuthenticated && user?.role === UserRole.ADMIN;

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
                <Link href="/bookings" className="transition hover:text-slate-900">
                  My Bookings
                </Link>
                <Link href="/payments" className="transition hover:text-slate-900">
                  Payments
                </Link>
                <Link href="/notifications" className="transition hover:text-slate-900">
                  Notifications
                </Link>
              </>
            )}
            {canOrganize && (
              <Link href="/organizer" className="transition hover:text-slate-900">
                Organizer
              </Link>
            )}
            {isAdmin && (
              <Link
                href="/admin"
                className="font-semibold text-indigo-600 transition hover:text-indigo-700"
              >
                Admin
              </Link>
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
