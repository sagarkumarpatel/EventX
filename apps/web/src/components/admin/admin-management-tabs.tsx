'use client';

import { BookingStatus, EventStatus, UserRole } from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  fetchAdminAuditLogs,
  fetchAdminBookings,
  fetchAdminEvents,
  fetchAdminUsers,
  moderateAdminEvent,
  updateAdminUser,
} from '@/lib/admin-api';
import { ApiClientError } from '@/lib/api-client';
import { formatMinorCurrency } from '@/lib/inventory-api';

type AdminTab = 'users' | 'events' | 'bookings' | 'audit';

interface AdminManagementTabsProps {
  currentAdminId: string;
  selectedEventId: string;
  fromDate: string;
  toDate: string;
  onFeedback: (msg: { type: 'ok' | 'err'; text: string }) => void;
}

interface PaginationFooterProps {
  meta?: { page: number; totalPages: number };
  onPageChange: (page: number) => void;
}

function PaginationFooter({ meta, onPageChange }: PaginationFooterProps) {
  if (!meta || meta.totalPages <= 1) {
    return null;
  }
  return (
    <div className="flex items-center justify-end gap-2 text-xs">
      <button
        type="button"
        disabled={meta.page <= 1}
        onClick={() => onPageChange(meta.page - 1)}
        className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
      >
        Prev
      </button>
      <span>
        Page {meta.page} of {meta.totalPages}
      </span>
      <button
        type="button"
        disabled={meta.page >= meta.totalPages}
        onClick={() => onPageChange(meta.page + 1)}
        className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
      >
        Next
      </button>
    </div>
  );
}

export function AdminManagementTabs({
  currentAdminId,
  selectedEventId,
  fromDate,
  toDate,
  onFeedback,
}: AdminManagementTabsProps) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<AdminTab>('users');

  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<UserRole | ''>('');
  const [userPage, setUserPage] = useState(1);

  const [eventSearch, setEventSearch] = useState('');
  const [eventStatusFilter, setEventStatusFilter] = useState<EventStatus | ''>('');
  const [eventPage, setEventPage] = useState(1);

  const [bookingStatusFilter, setBookingStatusFilter] = useState<BookingStatus | ''>('');
  const [bookingPage, setBookingPage] = useState(1);

  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditPage, setAuditPage] = useState(1);

  const usersQuery = useQuery({
    queryKey: ['admin-users', userSearch, userRoleFilter, userPage],
    queryFn: () =>
      fetchAdminUsers({
        search: userSearch || undefined,
        role: userRoleFilter || undefined,
        page: userPage,
        limit: 10,
      }),
    enabled: activeTab === 'users',
  });

  const eventsQuery = useQuery({
    queryKey: ['admin-events', eventSearch, eventStatusFilter, eventPage],
    queryFn: () =>
      fetchAdminEvents({
        search: eventSearch || undefined,
        status: eventStatusFilter || undefined,
        page: eventPage,
        limit: 10,
      }),
    enabled: activeTab === 'events',
  });

  const bookingsQuery = useQuery({
    queryKey: [
      'admin-bookings',
      bookingStatusFilter,
      selectedEventId,
      fromDate,
      toDate,
      bookingPage,
    ],
    queryFn: () =>
      fetchAdminBookings({
        status: bookingStatusFilter || undefined,
        eventId: selectedEventId || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        page: bookingPage,
        limit: 10,
      }),
    enabled: activeTab === 'bookings',
  });

  const auditQuery = useQuery({
    queryKey: ['admin-audit-logs', auditActionFilter, auditPage],
    queryFn: () =>
      fetchAdminAuditLogs({
        action: auditActionFilter || undefined,
        page: auditPage,
        limit: 15,
      }),
    enabled: activeTab === 'audit',
  });

  const updateUserMutation = useMutation({
    mutationFn: ({
      userId,
      role,
      isActive,
      reason,
    }: {
      userId: string;
      role?: UserRole;
      isActive?: boolean;
      reason?: string;
    }) => updateAdminUser(userId, { role, isActive, reason }),
    onSuccess: (updated) => {
      onFeedback({
        type: 'ok',
        text: `Updated ${updated.email} (${updated.role}, ${updated.isActive ? 'active' : 'suspended'}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      onFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to update user.',
      });
    },
  });

  const cancelEventMutation = useMutation({
    mutationFn: (eventId: string) =>
      moderateAdminEvent(eventId, {
        status: EventStatus.CANCELLED,
        reason: 'Moderated by platform administrator',
      }),
    onSuccess: (updated) => {
      onFeedback({
        type: 'ok',
        text: `Cancelled event "${updated.title}".`,
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      onFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to moderate event.',
      });
    },
  });

  const tabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'users', label: 'Users' },
    { id: 'events', label: 'Events' },
    { id: 'bookings', label: 'Bookings' },
    { id: 'audit', label: 'Audit Logs' },
  ];

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      aria-label="Platform administration controls"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* USERS TAB */}
      {activeTab === 'users' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-3">
            <input
              type="search"
              placeholder="Search name or email..."
              aria-label="Search users"
              value={userSearch}
              onChange={(e) => {
                setUserSearch(e.target.value);
                setUserPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800"
            />
            <select
              aria-label="Filter users by role"
              value={userRoleFilter}
              onChange={(e) => {
                setUserRoleFilter(e.target.value as UserRole | '');
                setUserPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All roles</option>
              <option value={UserRole.CUSTOMER}>CUSTOMER</option>
              <option value={UserRole.ORGANIZER}>ORGANIZER</option>
              <option value={UserRole.ADMIN}>ADMIN</option>
            </select>
          </div>

          {usersQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : usersQuery.isError ? (
            <p className="text-sm text-rose-700">Failed to load users.</p>
          ) : (usersQuery.data?.users ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No users matched the current filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead>
                  <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4">User</th>
                    <th className="py-2 pr-4">Role</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(usersQuery.data?.users ?? []).map((u) => {
                    const isSelf = u.id === currentAdminId;
                    return (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-slate-900">
                            {u.fullName}{' '}
                            {isSelf && (
                              <span className="ml-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                                You
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">{u.email}</div>
                        </td>
                        <td className="py-2.5 pr-4">
                          <select
                            aria-label={`Role for ${u.email}`}
                            disabled={isSelf || updateUserMutation.isPending}
                            value={u.role}
                            onChange={(e) =>
                              updateUserMutation.mutate({
                                userId: u.id,
                                role: e.target.value as UserRole,
                                reason: 'Admin role update',
                              })
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-50"
                          >
                            <option value={UserRole.CUSTOMER}>CUSTOMER</option>
                            <option value={UserRole.ORGANIZER}>ORGANIZER</option>
                            <option value={UserRole.ADMIN}>ADMIN</option>
                          </select>
                        </td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              u.isActive
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {u.isActive ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            disabled={isSelf || updateUserMutation.isPending}
                            onClick={() =>
                              updateUserMutation.mutate({
                                userId: u.id,
                                isActive: !u.isActive,
                                reason: u.isActive ? 'Admin suspension' : 'Admin reactivation',
                              })
                            }
                            className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          >
                            {u.isActive ? 'Suspend' : 'Activate'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <PaginationFooter meta={usersQuery.data?.meta} onPageChange={setUserPage} />
        </div>
      )}

      {/* EVENTS TAB */}
      {activeTab === 'events' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-3">
            <input
              type="search"
              placeholder="Search title or category..."
              aria-label="Search platform events"
              value={eventSearch}
              onChange={(e) => {
                setEventSearch(e.target.value);
                setEventPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800"
            />
            <select
              aria-label="Filter events by status"
              value={eventStatusFilter}
              onChange={(e) => {
                setEventStatusFilter(e.target.value as EventStatus | '');
                setEventPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All statuses</option>
              <option value={EventStatus.DRAFT}>DRAFT</option>
              <option value={EventStatus.PUBLISHED}>PUBLISHED</option>
              <option value={EventStatus.CANCELLED}>CANCELLED</option>
            </select>
          </div>

          {eventsQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : eventsQuery.isError ? (
            <p className="text-sm text-rose-700">Failed to load events.</p>
          ) : (eventsQuery.data?.events ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No events matched the current filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead>
                  <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4">Event</th>
                    <th className="py-2 pr-4">Organizer</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Bookings</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(eventsQuery.data?.events ?? []).map((evt) => (
                    <tr key={evt.id}>
                      <td className="py-2.5 pr-4">
                        <div className="font-medium text-slate-900">{evt.title}</div>
                        <div className="text-xs text-slate-500">
                          {evt.venueName} ({evt.venueCity}) ·{' '}
                          {new Date(evt.startsAt).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-600">
                        <div>{evt.organizerName}</div>
                        <div>{evt.organizerEmail}</div>
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {evt.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-700">
                        {evt.confirmedBookings}/{evt.totalBookings} confirmed
                      </td>
                      <td className="py-2.5 text-right">
                        {evt.status !== EventStatus.CANCELLED ? (
                          <button
                            type="button"
                            disabled={cancelEventMutation.isPending}
                            onClick={() => cancelEventMutation.mutate(evt.id)}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                          >
                            Cancel Event
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Cancelled</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <PaginationFooter meta={eventsQuery.data?.meta} onPageChange={setEventPage} />
        </div>
      )}

      {/* BOOKINGS TAB */}
      {activeTab === 'bookings' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-3">
            <select
              aria-label="Filter platform bookings by status"
              value={bookingStatusFilter}
              onChange={(e) => {
                setBookingStatusFilter(e.target.value as BookingStatus | '');
                setBookingPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All booking statuses</option>
              <option value={BookingStatus.PENDING_PAYMENT}>PENDING_PAYMENT</option>
              <option value={BookingStatus.CONFIRMED}>CONFIRMED</option>
              <option value={BookingStatus.CANCELLED}>CANCELLED</option>
              <option value={BookingStatus.EXPIRED}>EXPIRED</option>
            </select>
          </div>

          {bookingsQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : bookingsQuery.isError ? (
            <p className="text-sm text-rose-700">Failed to load bookings.</p>
          ) : (bookingsQuery.data?.bookings ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No bookings matched the current filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead>
                  <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4">Customer</th>
                    <th className="py-2 pr-4">Event</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Seats</th>
                    <th className="py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(bookingsQuery.data?.bookings ?? []).map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 pr-4">
                        <div className="font-medium text-slate-900">{b.userFullName}</div>
                        <div className="text-xs text-slate-500">{b.userEmail}</div>
                      </td>
                      <td className="py-2.5 pr-4">
                        <div className="text-slate-900">{b.eventTitle}</div>
                        <div className="text-xs text-slate-500">
                          {new Date(b.createdAt).toLocaleString()}
                        </div>
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {b.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-700">{b.itemCount}</td>
                      <td className="py-2.5 text-right font-semibold text-slate-900">
                        {formatMinorCurrency(b.totalMinor, b.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <PaginationFooter meta={bookingsQuery.data?.meta} onPageChange={setBookingPage} />
        </div>
      )}

      {/* AUDIT LOGS TAB */}
      {activeTab === 'audit' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-3">
            <select
              aria-label="Filter audit logs by action"
              value={auditActionFilter}
              onChange={(e) => {
                setAuditActionFilter(e.target.value);
                setAuditPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All audit actions</option>
              <option value="ADMIN_USER_UPDATED">ADMIN_USER_UPDATED</option>
              <option value="ADMIN_EVENT_CANCELLED">ADMIN_EVENT_CANCELLED</option>
              <option value="PAYMENT_REFUNDED">PAYMENT_REFUNDED</option>
              <option value="LATE_PAYMENT_AUTO_REFUNDED">LATE_PAYMENT_AUTO_REFUNDED</option>
            </select>
          </div>

          {auditQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : auditQuery.isError ? (
            <p className="text-sm text-rose-700">Failed to load audit logs.</p>
          ) : (auditQuery.data?.logs ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No audit records found.</p>
          ) : (
            <ul className="space-y-2.5">
              {(auditQuery.data?.logs ?? []).map((log) => (
                <li
                  key={log.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono font-semibold text-indigo-700">
                        {log.action}
                      </span>
                      <span className="font-medium text-slate-800">
                        {log.targetType} ({log.targetId.slice(0, 8)}...)
                      </span>
                    </div>
                    <span className="text-slate-500">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">
                    Actor: {log.actorEmail ?? 'System'} · Metadata:{' '}
                    <code className="text-[11px] text-slate-700">
                      {JSON.stringify(log.metadata)}
                    </code>
                  </p>
                </li>
              ))}
            </ul>
          )}
          <PaginationFooter meta={auditQuery.data?.meta} onPageChange={setAuditPage} />
        </div>
      )}
    </section>
  );
}
