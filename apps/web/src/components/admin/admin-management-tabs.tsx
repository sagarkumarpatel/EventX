'use client';

import {
  BookingStatus,
  EventCancellationRequestStatus,
  EventStatus,
  NotificationStatus,
  OrganizerApplicationStatus,
  PaymentStatus,
  UserRole,
  type AdminEventSummaryDto,
  type OrganizerApplicationDecision,
  type PaginationMeta,
  type UserProfile,
} from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import {
  deleteAdminEvent,
  fetchAdminAuditLogs,
  fetchAdminBookings,
  fetchAdminCancellationRequests,
  fetchAdminEvents,
  fetchAdminNotifications,
  fetchAdminPayments,
  fetchAdminUsers,
  moderateAdminEvent,
  reviewAdminCancellationRequest,
  updateAdminUser,
} from '@/lib/admin-api';
import { ApiClientError } from '@/lib/api-client';
import { formatMinorCurrency } from '@/lib/inventory-api';
import {
  fetchAdminOrganizerApplications,
  reviewAdminOrganizerApplication,
} from '@/lib/organizer-applications-api';
import { getPaymentStatusBadgeClass, refundPayment } from '@/lib/payments-api';

type AdminTab =
  | 'customers'
  | 'requests'
  | 'organizers'
  | 'events'
  | 'cancellation-requests'
  | 'bookings'
  | 'payments'
  | 'notifications'
  | 'audit';

interface AdminManagementTabsProps {
  currentAdminId: string;
  selectedEventId: string;
  fromDate: string;
  toDate: string;
  onFeedback: (msg: { type: 'ok' | 'err'; text: string }) => void;
}

interface PaginationFooterProps {
  meta?: PaginationMeta;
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

interface UserDirectoryPanelProps {
  role: UserRole.CUSTOMER | UserRole.ORGANIZER;
  searchLabel: string;
  searchPlaceholder: string;
  emptyLabel: string;
  currentAdminId: string;
  users: UserProfile[];
  meta?: PaginationMeta;
  isLoading: boolean;
  isError: boolean;
  search: string;
  statusFilter: '' | 'true' | 'false';
  isMutating: boolean;
  onSearchChange: (value: string) => void;
  onStatusFilterChange: (value: '' | 'true' | 'false') => void;
  onPageChange: (page: number) => void;
  onToggleActive: (user: UserProfile) => void;
  onRevokeOrganizer?: (user: UserProfile) => void;
}

function UserDirectoryPanel({
  role,
  searchLabel,
  searchPlaceholder,
  emptyLabel,
  currentAdminId,
  users,
  meta,
  isLoading,
  isError,
  search,
  statusFilter,
  isMutating,
  onSearchChange,
  onStatusFilterChange,
  onPageChange,
  onToggleActive,
  onRevokeOrganizer,
}: UserDirectoryPanelProps) {
  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap gap-3">
        <input
          type="search"
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800"
        />
        <select
          aria-label={`Filter ${role.toLowerCase()}s by status`}
          value={statusFilter}
          onChange={(e) => onStatusFilterChange(e.target.value as '' | 'true' | 'false')}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
        >
          <option value="">All account statuses</option>
          <option value="true">Active</option>
          <option value="false">Suspended</option>
        </select>
      </div>

      {isLoading ? (
        <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
      ) : isError ? (
        <p className="text-sm text-rose-700">Failed to load {role.toLowerCase()} directory.</p>
      ) : users.length === 0 ? (
        <p className="text-sm text-slate-500">{emptyLabel}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead>
              <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">
                  {role === UserRole.ORGANIZER ? 'Organizer' : 'Customer'}
                </th>
                <th className="py-2 pr-4">Joined</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => {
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
                    <td className="py-2.5 pr-4 text-xs text-slate-600">
                      {new Date(u.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          u.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {u.isActive ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-2">
                        {onRevokeOrganizer && role === UserRole.ORGANIZER && (
                          <button
                            type="button"
                            disabled={isSelf || isMutating}
                            onClick={() => onRevokeOrganizer(u)}
                            className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-40"
                          >
                            Revoke Organizer
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSelf || isMutating}
                          onClick={() => onToggleActive(u)}
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          {u.isActive ? 'Suspend' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <PaginationFooter meta={meta} onPageChange={onPageChange} />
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
  const [activeTab, setActiveTab] = useState<AdminTab>('customers');

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerStatus, setCustomerStatus] = useState<'' | 'true' | 'false'>('');
  const [customerPage, setCustomerPage] = useState(1);

  const [organizerSearch, setOrganizerSearch] = useState('');
  const [organizerStatus, setOrganizerStatus] = useState<'' | 'true' | 'false'>('');
  const [organizerPage, setOrganizerPage] = useState(1);

  const [requestSearch, setRequestSearch] = useState('');
  const [requestStatusFilter, setRequestStatusFilter] = useState<OrganizerApplicationStatus | ''>(
    OrganizerApplicationStatus.PENDING,
  );
  const [requestPage, setRequestPage] = useState(1);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const [eventSearch, setEventSearch] = useState('');
  const [eventStatusFilter, setEventStatusFilter] = useState<EventStatus | 'EXPIRED' | ''>('');
  const [eventPage, setEventPage] = useState(1);
  const [confirmDeleteEvent, setConfirmDeleteEvent] = useState<AdminEventSummaryDto | null>(null);

  const [bookingStatusFilter, setBookingStatusFilter] = useState<BookingStatus | ''>('');
  const [bookingEventStatusFilter, setBookingEventStatusFilter] = useState<EventStatus | ''>('');
  const [bookingEventIdOverride, setBookingEventIdOverride] = useState('');
  const [bookingPage, setBookingPage] = useState(1);

  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditPage, setAuditPage] = useState(1);

  const [cancelReqStatusFilter, setCancelReqStatusFilter] = useState<
    EventCancellationRequestStatus | ''
  >(EventCancellationRequestStatus.PENDING);
  const [cancelReqPage, setCancelReqPage] = useState(1);
  const [cancelReqNotes, setCancelReqNotes] = useState<Record<string, string>>({});

  const [payEventFilter, setPayEventFilter] = useState('');
  const [paySearch, setPaySearch] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState<PaymentStatus | ''>('');
  const [payFrom, setPayFrom] = useState('');
  const [payTo, setPayTo] = useState('');
  const [payPage, setPayPage] = useState(1);

  const [notifEventFilter, setNotifEventFilter] = useState('');
  const [notifStatusFilter, setNotifStatusFilter] = useState<NotificationStatus | ''>('');
  const [notifSearch, setNotifSearch] = useState('');
  const [notifPage, setNotifPage] = useState(1);

  const pendingCountQuery = useQuery({
    queryKey: ['admin-organizer-applications-pending-count'],
    queryFn: () =>
      fetchAdminOrganizerApplications({
        status: OrganizerApplicationStatus.PENDING,
        page: 1,
        limit: 1,
      }),
  });

  const pendingCancelCountQuery = useQuery({
    queryKey: ['admin-cancellation-requests-pending-count'],
    queryFn: () =>
      fetchAdminCancellationRequests({
        status: EventCancellationRequestStatus.PENDING,
        page: 1,
        limit: 1,
      }),
  });

  const cancelRequestsQuery = useQuery({
    queryKey: ['admin-cancellation-requests', cancelReqStatusFilter, cancelReqPage],
    queryFn: () =>
      fetchAdminCancellationRequests({
        status: cancelReqStatusFilter || undefined,
        page: cancelReqPage,
        limit: 10,
      }),
    enabled: activeTab === 'cancellation-requests',
  });

  const eventOptionsQuery = useQuery({
    queryKey: ['admin-event-options'],
    queryFn: () => fetchAdminEvents({ page: 1, limit: 100 }),
    enabled: activeTab === 'payments' || activeTab === 'notifications',
  });

  const paymentsQuery = useQuery({
    queryKey: [
      'admin-global-payments',
      payEventFilter,
      paySearch,
      payStatusFilter,
      payFrom,
      payTo,
      payPage,
    ],
    queryFn: () =>
      fetchAdminPayments({
        eventId: payEventFilter || undefined,
        search: paySearch || undefined,
        status: payStatusFilter || undefined,
        from: payFrom ? new Date(`${payFrom}T00:00:00.000Z`).toISOString() : undefined,
        to: payTo ? new Date(`${payTo}T23:59:59.999Z`).toISOString() : undefined,
        page: payPage,
        limit: 10,
      }),
    enabled: activeTab === 'payments',
  });

  const globalNotificationsQuery = useQuery({
    queryKey: [
      'admin-global-notifications',
      notifEventFilter,
      notifStatusFilter,
      notifSearch,
      notifPage,
    ],
    queryFn: () =>
      fetchAdminNotifications({
        eventId: notifEventFilter || undefined,
        status: notifStatusFilter || undefined,
        search: notifSearch || undefined,
        page: notifPage,
        limit: 10,
      }),
    enabled: activeTab === 'notifications',
  });

  const customersQuery = useQuery({
    queryKey: ['admin-customers', customerSearch, customerStatus, customerPage],
    queryFn: () =>
      fetchAdminUsers({
        role: UserRole.CUSTOMER,
        isActive: customerStatus === '' ? undefined : customerStatus === 'true',
        search: customerSearch || undefined,
        page: customerPage,
        limit: 10,
      }),
    enabled: activeTab === 'customers',
  });

  const organizersQuery = useQuery({
    queryKey: ['admin-organizers', organizerSearch, organizerStatus, organizerPage],
    queryFn: () =>
      fetchAdminUsers({
        role: UserRole.ORGANIZER,
        isActive: organizerStatus === '' ? undefined : organizerStatus === 'true',
        search: organizerSearch || undefined,
        page: organizerPage,
        limit: 10,
      }),
    enabled: activeTab === 'organizers',
  });

  const requestsQuery = useQuery({
    queryKey: ['admin-organizer-applications', requestStatusFilter, requestSearch, requestPage],
    queryFn: () =>
      fetchAdminOrganizerApplications({
        status: requestStatusFilter || undefined,
        search: requestSearch || undefined,
        page: requestPage,
        limit: 10,
      }),
    enabled: activeTab === 'requests',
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

  const effectiveBookingEventId = bookingEventIdOverride || selectedEventId;

  const bookingsQuery = useQuery({
    queryKey: [
      'admin-bookings',
      bookingStatusFilter,
      bookingEventStatusFilter,
      effectiveBookingEventId,
      fromDate,
      toDate,
      bookingPage,
    ],
    queryFn: () =>
      fetchAdminBookings({
        status: bookingStatusFilter || undefined,
        eventStatus: bookingEventStatusFilter || undefined,
        eventId: effectiveBookingEventId || undefined,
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
        text: updated.isActive
          ? `Updated ${updated.email} (${updated.role}, active).`
          : `Suspended ${updated.email} — sessions revoked and active organizer events cancelled.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-organizers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      onFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to update user.',
      });
    },
  });

  const reviewRequestMutation = useMutation({
    mutationFn: ({
      applicationId,
      decision,
      reviewNote,
    }: {
      applicationId: string;
      decision: OrganizerApplicationDecision;
      reviewNote?: string;
    }) => reviewAdminOrganizerApplication(applicationId, { decision, reviewNote }),
    onSuccess: (reviewed) => {
      onFeedback({
        type: 'ok',
        text:
          reviewed.status === OrganizerApplicationStatus.APPROVED
            ? `Approved "${reviewed.organizationName}" — ${reviewed.applicant.email} is now an ORGANIZER.`
            : `Rejected organizer request from "${reviewed.organizationName}".`,
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-organizer-applications'] });
      void queryClient.invalidateQueries({
        queryKey: ['admin-organizer-applications-pending-count'],
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-customers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-organizers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      onFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to review application.',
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
      void queryClient.invalidateQueries({ queryKey: ['admin-bookings'] });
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

  const deleteEventMutation = useMutation({
    mutationFn: (eventId: string) => deleteAdminEvent(eventId),
    onSuccess: (result) => {
      setConfirmDeleteEvent(null);
      if (result.deleted) {
        onFeedback({
          type: 'ok',
          text: `Permanently deleted "${result.title}" (${result.refundedCount} refund(s) settled). Financial & audit records are preserved.`,
        });
      } else {
        onFeedback({
          type: 'err',
          text: `Deletion pending for "${result.title}": new bookings are disabled, ${result.refundedCount} refunded, ${result.refundPendingCount} pending, ${result.refundFailedCount} failed. Retry refunds to finalize deletion.`,
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['admin-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-event-options'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-event-filter-options'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      setConfirmDeleteEvent(null);
      onFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Unable to delete event.',
      });
    },
  });

  const refundCustomerMutation = useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: string; reason: string }) =>
      refundPayment(paymentId, reason),
    onSuccess: (refunded) => {
      onFeedback({
        type: 'ok',
        text: `Refunded ${formatMinorCurrency(refunded.refundedMinor, refunded.currency)} cleanly and released seats.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-analytics-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      onFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to refund customer payment.',
      });
    },
  });

  const reviewCancelRequestMutation = useMutation({
    mutationFn: ({
      id,
      decision,
      adminNote,
    }: {
      id: string;
      decision: 'APPROVED' | 'REJECTED';
      adminNote?: string;
    }) => reviewAdminCancellationRequest(id, { decision, adminNote }),
    onSuccess: (reviewed) => {
      const summary = reviewed.cancellationSummary;
      const msg =
        reviewed.status === EventCancellationRequestStatus.APPROVED && summary
          ? `Cancellation request approved. Event cancelled (${summary.refundedCount} refunded, ${summary.refundPendingCount} refund pending).`
          : `Cancellation request ${reviewed.status.toLowerCase()}.`;
      onFeedback({ type: 'ok', text: msg });
      void queryClient.invalidateQueries({ queryKey: ['admin-cancellation-requests'] });
      void queryClient.invalidateQueries({
        queryKey: ['admin-cancellation-requests-pending-count'],
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      onFeedback({
        type: 'err',
        text:
          err instanceof ApiClientError ? err.message : 'Failed to review cancellation request.',
      });
    },
  });

  const pendingCount = pendingCountQuery.data?.meta?.totalItems ?? 0;
  const pendingCancelCount = pendingCancelCountQuery.data?.meta?.totalItems ?? 0;

  const tabs: Array<{ id: AdminTab; label: string; badge?: number }> = [
    { id: 'customers', label: 'Customers' },
    { id: 'requests', label: 'Organizer Requests', badge: pendingCount },
    { id: 'organizers', label: 'Organizers' },
    { id: 'events', label: 'Events' },
    {
      id: 'cancellation-requests',
      label: 'Cancellation Requests',
      badge: pendingCancelCount,
    },
    { id: 'bookings', label: 'Bookings' },
    { id: 'payments', label: 'Payments' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'audit', label: 'Audit Logs' },
  ];

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      aria-label="Platform administration controls"
    >
      {pendingCount > 0 && activeTab !== 'requests' && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"
        >
          <span>
            <strong>{pendingCount}</strong> pending organizer onboarding{' '}
            {pendingCount === 1 ? 'request' : 'requests'} awaiting verification.
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('requests')}
            className="rounded-md bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700"
          >
            Review Requests
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                    activeTab === tab.id ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* CUSTOMERS TAB */}
      {activeTab === 'customers' && (
        <UserDirectoryPanel
          role={UserRole.CUSTOMER}
          searchLabel="Search customers"
          searchPlaceholder="Search customer name or email..."
          emptyLabel="No customers matched the current filters."
          currentAdminId={currentAdminId}
          users={customersQuery.data?.users ?? []}
          meta={customersQuery.data?.meta}
          isLoading={customersQuery.isLoading}
          isError={customersQuery.isError}
          search={customerSearch}
          statusFilter={customerStatus}
          isMutating={updateUserMutation.isPending}
          onSearchChange={(val) => {
            setCustomerSearch(val);
            setCustomerPage(1);
          }}
          onStatusFilterChange={(val) => {
            setCustomerStatus(val);
            setCustomerPage(1);
          }}
          onPageChange={setCustomerPage}
          onToggleActive={(u) =>
            updateUserMutation.mutate({
              userId: u.id,
              isActive: !u.isActive,
              reason: u.isActive ? 'Customer account suspended' : 'Customer account reactivated',
            })
          }
        />
      )}

      {/* ORGANIZER REQUESTS TAB */}
      {activeTab === 'requests' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-3">
            <input
              type="search"
              placeholder="Search organization, city, or applicant email..."
              aria-label="Search organizer requests"
              value={requestSearch}
              onChange={(e) => {
                setRequestSearch(e.target.value);
                setRequestPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800"
            />
            <select
              aria-label="Filter organizer requests by status"
              value={requestStatusFilter}
              onChange={(e) => {
                setRequestStatusFilter(e.target.value as OrganizerApplicationStatus | '');
                setRequestPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All statuses</option>
              <option value={OrganizerApplicationStatus.PENDING}>PENDING</option>
              <option value={OrganizerApplicationStatus.APPROVED}>APPROVED</option>
              <option value={OrganizerApplicationStatus.REJECTED}>REJECTED</option>
            </select>
          </div>

          {requestsQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : requestsQuery.isError ? (
            <p className="text-sm text-rose-700">Failed to load organizer onboarding requests.</p>
          ) : (requestsQuery.data?.applications ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">
              No organizer requests matched the current filters.
            </p>
          ) : (
            <div className="space-y-3">
              {(requestsQuery.data?.applications ?? []).map((app) => {
                const noteValue = reviewNotes[app.id] ?? '';
                const isPending = app.status === OrganizerApplicationStatus.PENDING;
                return (
                  <article
                    key={app.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900">
                          {app.organizationName}
                        </h3>
                        <p className="text-xs text-slate-600">
                          Applicant: <span className="font-medium">{app.applicant.fullName}</span> (
                          {app.applicant.email}) · {app.city} · {app.eventCategory}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          app.status === OrganizerApplicationStatus.APPROVED
                            ? 'bg-emerald-50 text-emerald-700'
                            : app.status === OrganizerApplicationStatus.REJECTED
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {app.status}
                      </span>
                    </div>

                    <dl className="mt-3 grid gap-2 text-xs text-slate-700 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <dt className="text-slate-500">Business Email</dt>
                        <dd className="font-medium">{app.businessEmail}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Phone</dt>
                        <dd className="font-medium">{app.contactPhone}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Tax / Business ID</dt>
                        <dd className="font-mono">{app.taxOrBusinessId || 'Not provided'}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Website</dt>
                        <dd className="truncate">
                          {app.websiteUrl ? (
                            <a
                              href={app.websiteUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-indigo-600 underline"
                            >
                              {app.websiteUrl}
                            </a>
                          ) : (
                            'Not provided'
                          )}
                        </dd>
                      </div>
                    </dl>

                    <p className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                      {app.description}
                    </p>

                    {isPending ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          aria-label={`Review note for ${app.organizationName}`}
                          placeholder="Verification note (required if rejecting)..."
                          value={noteValue}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [app.id]: e.target.value }))
                          }
                          className="min-w-[240px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
                        />
                        <button
                          type="button"
                          disabled={reviewRequestMutation.isPending}
                          onClick={() =>
                            reviewRequestMutation.mutate({
                              applicationId: app.id,
                              decision: 'APPROVE',
                              reviewNote: noteValue.trim() || undefined,
                            })
                          }
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                        >
                          Approve as Organizer
                        </button>
                        <button
                          type="button"
                          disabled={reviewRequestMutation.isPending}
                          onClick={() =>
                            reviewRequestMutation.mutate({
                              applicationId: app.id,
                              decision: 'REJECT',
                              reviewNote: noteValue.trim(),
                            })
                          }
                          className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-slate-500">
                        Reviewed by {app.reviewedBy?.email ?? 'Admin'} on{' '}
                        {app.reviewedAt ? new Date(app.reviewedAt).toLocaleString() : 'N/A'}
                        {app.reviewNote ? ` · Note: ${app.reviewNote}` : ''}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          <PaginationFooter meta={requestsQuery.data?.meta} onPageChange={setRequestPage} />
        </div>
      )}

      {/* ORGANIZERS TAB */}
      {activeTab === 'organizers' && (
        <UserDirectoryPanel
          role={UserRole.ORGANIZER}
          searchLabel="Search organizers"
          searchPlaceholder="Search organizer name or email..."
          emptyLabel="No verified organizers matched the current filters."
          currentAdminId={currentAdminId}
          users={organizersQuery.data?.users ?? []}
          meta={organizersQuery.data?.meta}
          isLoading={organizersQuery.isLoading}
          isError={organizersQuery.isError}
          search={organizerSearch}
          statusFilter={organizerStatus}
          isMutating={updateUserMutation.isPending}
          onSearchChange={(val) => {
            setOrganizerSearch(val);
            setOrganizerPage(1);
          }}
          onStatusFilterChange={(val) => {
            setOrganizerStatus(val);
            setOrganizerPage(1);
          }}
          onPageChange={setOrganizerPage}
          onToggleActive={(u) =>
            updateUserMutation.mutate({
              userId: u.id,
              isActive: !u.isActive,
              reason: u.isActive ? 'Organizer account suspended' : 'Organizer account reactivated',
            })
          }
          onRevokeOrganizer={(u) =>
            updateUserMutation.mutate({
              userId: u.id,
              role: UserRole.CUSTOMER,
              reason: 'Organizer privileges revoked by admin',
            })
          }
        />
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
                setEventStatusFilter(e.target.value as EventStatus | 'EXPIRED' | '');
                setEventPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All statuses</option>
              <option value={EventStatus.PUBLISHED}>PUBLISHED</option>
              <option value="EXPIRED">EXPIRED</option>
              <option value={EventStatus.CANCELLED}>CANCELLED</option>
              <option value={EventStatus.DRAFT}>DRAFT</option>
            </select>
          </div>

          {eventsQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : eventsQuery.isError ? (
            <p className="text-sm text-rose-700">
              {eventsQuery.error instanceof ApiClientError
                ? eventsQuery.error.message
                : 'Failed to load events.'}
            </p>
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
                  {(eventsQuery.data?.events ?? []).map((evt) => {
                    const isExpired =
                      evt.status !== EventStatus.CANCELLED &&
                      (evt.isExpired || new Date(evt.endsAt) <= new Date());

                    return (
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
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                evt.status === EventStatus.CANCELLED
                                  ? 'bg-rose-50 text-rose-700'
                                  : isExpired
                                    ? 'bg-amber-50 text-amber-800'
                                    : evt.status === EventStatus.PUBLISHED
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {isExpired ? 'EXPIRED' : evt.status}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-slate-700">
                          {evt.confirmedBookings}/{evt.totalBookings} confirmed
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            <Link
                              href={`/admin/events/${evt.id}`}
                              className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                            >
                              Manage Event
                            </Link>
                            {evt.status !== EventStatus.CANCELLED && (
                              <button
                                type="button"
                                disabled={cancelEventMutation.isPending}
                                onClick={() => cancelEventMutation.mutate(evt.id)}
                                className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                              >
                                Cancel Event
                              </button>
                            )}
                            {evt.status === EventStatus.CANCELLED && evt.confirmedBookings > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setBookingEventIdOverride(evt.id);
                                  setBookingStatusFilter(BookingStatus.CONFIRMED);
                                  setBookingEventStatusFilter(EventStatus.CANCELLED);
                                  setBookingPage(1);
                                  setActiveTab('bookings');
                                }}
                                className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                              >
                                Refund Paid Customers ({evt.confirmedBookings})
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={deleteEventMutation.isPending}
                              onClick={() => setConfirmDeleteEvent(evt)}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                            >
                              Delete Event
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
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
          <div className="flex flex-wrap items-center gap-3">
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

            <select
              aria-label="Filter bookings by event status"
              value={bookingEventStatusFilter}
              onChange={(e) => {
                setBookingEventStatusFilter(e.target.value as EventStatus | '');
                setBookingPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All event statuses</option>
              <option value={EventStatus.PUBLISHED}>PUBLISHED Events</option>
              <option value={EventStatus.CANCELLED}>CANCELLED Events</option>
              <option value={EventStatus.DRAFT}>DRAFT Events</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setBookingEventIdOverride('');
                setBookingStatusFilter(BookingStatus.CONFIRMED);
                setBookingEventStatusFilter(EventStatus.CANCELLED);
                setBookingPage(1);
              }}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
            >
              Needs Refund (Cancelled Events)
            </button>

            {bookingEventIdOverride && (
              <button
                type="button"
                onClick={() => {
                  setBookingEventIdOverride('');
                  setBookingPage(1);
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
              >
                Clear event filter
              </button>
            )}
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
                    <th className="py-2 pr-4">Booking</th>
                    <th className="py-2 pr-4">Payment</th>
                    <th className="py-2 pr-4">Seats</th>
                    <th className="py-2 pr-4 text-right">Total</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(bookingsQuery.data?.bookings ?? []).map((b) => {
                    const canRefund = b.latestPayment?.status === PaymentStatus.SUCCEEDED;
                    return (
                      <tr key={b.id}>
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-slate-900">{b.userFullName}</div>
                          <div className="text-xs text-slate-500">{b.userEmail}</div>
                        </td>
                        <td className="py-2.5 pr-4">
                          <div className="flex items-center gap-1.5 text-slate-900">
                            <span>{b.eventTitle}</span>
                            {b.eventStatus === EventStatus.CANCELLED && (
                              <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                EVENT CANCELLED
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {new Date(b.createdAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="py-2.5 pr-4">
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            {b.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              b.latestPayment?.status === PaymentStatus.SUCCEEDED
                                ? 'bg-emerald-50 text-emerald-700'
                                : b.latestPayment?.status === PaymentStatus.REFUNDED
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {b.latestPayment?.status ?? 'UNPAID'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-slate-700">{b.itemCount}</td>
                        <td className="py-2.5 pr-4 text-right font-semibold text-slate-900">
                          {formatMinorCurrency(b.totalMinor, b.currency)}
                        </td>
                        <td className="py-2.5 text-right">
                          {canRefund && b.latestPayment ? (
                            <button
                              type="button"
                              disabled={refundCustomerMutation.isPending}
                              onClick={() =>
                                refundCustomerMutation.mutate({
                                  paymentId: b.latestPayment!.id,
                                  reason:
                                    b.eventStatus === EventStatus.CANCELLED
                                      ? 'Event cancelled — admin refund to customer'
                                      : 'Admin initiated booking refund',
                                })
                              }
                              className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                            >
                              Refund Customer
                            </button>
                          ) : b.latestPayment?.status === PaymentStatus.REFUNDED ? (
                            <span className="text-xs font-medium text-indigo-600">Refunded</span>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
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
              <option value="ORGANIZER_APPLICATION_SUBMITTED">
                ORGANIZER_APPLICATION_SUBMITTED
              </option>
              <option value="ORGANIZER_APPLICATION_APPROVED">ORGANIZER_APPLICATION_APPROVED</option>
              <option value="ORGANIZER_APPLICATION_REJECTED">ORGANIZER_APPLICATION_REJECTED</option>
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

      {/* EVENT CANCELLATION REQUESTS TAB */}
      {activeTab === 'cancellation-requests' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Filter cancellation requests by status"
              value={cancelReqStatusFilter}
              onChange={(e) => {
                setCancelReqStatusFilter(e.target.value as EventCancellationRequestStatus | '');
                setCancelReqPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value={EventCancellationRequestStatus.PENDING}>Pending</option>
              <option value={EventCancellationRequestStatus.APPROVED}>Approved</option>
              <option value={EventCancellationRequestStatus.REJECTED}>Rejected</option>
              <option value="">All requests</option>
            </select>
          </div>

          {cancelRequestsQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : cancelRequestsQuery.isError ? (
            <p className="text-sm text-rose-700">Failed to load event cancellation requests.</p>
          ) : (cancelRequestsQuery.data?.requests ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No event cancellation requests found.</p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {(cancelRequestsQuery.data?.requests ?? []).map((req) => (
                <div key={req.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {req.event?.title ?? 'Event'}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                            req.status === EventCancellationRequestStatus.PENDING
                              ? 'bg-amber-50 text-amber-800'
                              : req.status === EventCancellationRequestStatus.APPROVED
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {req.status}
                        </span>
                        {req.confirmedPaidBookingsCount !== undefined && (
                          <span className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                            {req.confirmedPaidBookingsCount} confirmed paid booking(s)
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Requested by: {req.requestedBy?.fullName ?? 'Organizer'} (
                        {req.requestedBy?.email ?? req.requestedById}) ·{' '}
                        {new Date(req.createdAt).toLocaleString()}
                      </p>
                      <p className="mt-1.5 text-sm text-slate-700">
                        <strong>Reason:</strong> {req.reason}
                      </p>
                      {req.adminNote && (
                        <p className="mt-1 text-xs text-slate-600">
                          <strong>Admin Note:</strong> {req.adminNote}
                        </p>
                      )}
                    </div>

                    {req.status === EventCancellationRequestStatus.PENDING && (
                      <div className="flex flex-col gap-2 sm:items-end">
                        <input
                          type="text"
                          placeholder="Optional admin note..."
                          value={cancelReqNotes[req.id] ?? ''}
                          onChange={(e) =>
                            setCancelReqNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          className="w-60 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={reviewCancelRequestMutation.isPending}
                            onClick={() =>
                              reviewCancelRequestMutation.mutate({
                                id: req.id,
                                decision: 'APPROVED',
                                adminNote: cancelReqNotes[req.id]?.trim() || undefined,
                              })
                            }
                            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            Approve &amp; Refund
                          </button>
                          <button
                            type="button"
                            disabled={reviewCancelRequestMutation.isPending}
                            onClick={() =>
                              reviewCancelRequestMutation.mutate({
                                id: req.id,
                                decision: 'REJECTED',
                                adminNote: cancelReqNotes[req.id]?.trim() || undefined,
                              })
                            }
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          <PaginationFooter meta={cancelRequestsQuery.data?.meta} onPageChange={setCancelReqPage} />
        </div>
      )}

      {/* GLOBAL PAYMENTS TAB */}
      {activeTab === 'payments' && (
        <div className="mt-4 space-y-4">
          {paymentsQuery.data && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <span className="text-slate-500">Successful Payments</span>
                <p className="mt-0.5 text-base font-bold text-emerald-700">
                  {paymentsQuery.data.totals.successfulCount} (
                  {formatMinorCurrency(paymentsQuery.data.totals.grossCollectedMinor, 'USD')})
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <span className="text-slate-500">Total Refunded</span>
                <p className="mt-0.5 text-base font-bold text-indigo-700">
                  {formatMinorCurrency(paymentsQuery.data.totals.totalRefundedMinor, 'USD')}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <span className="text-slate-500">Net Collected</span>
                <p className="mt-0.5 text-base font-bold text-slate-900">
                  {formatMinorCurrency(paymentsQuery.data.totals.netCollectedMinor, 'USD')}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <select
              aria-label="Filter payments by event"
              value={payEventFilter}
              onChange={(e) => {
                setPayEventFilter(e.target.value);
                setPayPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All events</option>
              {(eventOptionsQuery.data?.events ?? []).map((evt) => (
                <option key={evt.id} value={evt.id}>
                  {evt.title}
                </option>
              ))}
            </select>
            <input
              type="search"
              placeholder="Search customer, event, or tx ID..."
              value={paySearch}
              onChange={(e) => {
                setPaySearch(e.target.value);
                setPayPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
            <select
              aria-label="Filter payments by status"
              value={payStatusFilter}
              onChange={(e) => {
                setPayStatusFilter(e.target.value as PaymentStatus | '');
                setPayPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All statuses</option>
              {Object.values(PaymentStatus).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <input
              type="date"
              aria-label="Global payments from date"
              value={payFrom}
              onChange={(e) => {
                setPayFrom(e.target.value);
                setPayPage(1);
              }}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
            />
            <input
              type="date"
              aria-label="Global payments to date"
              value={payTo}
              onChange={(e) => {
                setPayTo(e.target.value);
                setPayPage(1);
              }}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
            />
          </div>

          {paymentsQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : paymentsQuery.isError ? (
            <p className="text-sm text-rose-700">Failed to load platform payments.</p>
          ) : (paymentsQuery.data?.payments ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No transactions matched the current filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="text-xs font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Transaction / Booking</th>
                    <th className="py-2 pr-4">Event</th>
                    <th className="py-2 pr-4">Customer</th>
                    <th className="py-2 pr-4">Amount</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Date</th>
                    <th className="py-2 text-right">Event Mgmt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(paymentsQuery.data?.payments ?? []).map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 pr-4 text-xs">
                        <div className="font-mono text-slate-900">
                          {p.providerPaymentId ?? p.providerOrderId}
                        </div>
                        <div className="text-slate-500">Booking: {p.bookingId.slice(0, 8)}...</div>
                      </td>
                      <td className="py-2.5 pr-4 text-xs">
                        <div className="font-medium text-slate-900">{p.eventTitle}</div>
                        <div className="text-slate-500">{p.eventStatus}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-xs">
                        <div className="font-medium text-slate-900">{p.userFullName}</div>
                        <div className="text-slate-500">{p.userEmail}</div>
                      </td>
                      <td className="py-2.5 pr-4 font-semibold text-slate-900">
                        {formatMinorCurrency(p.amountMinor, p.currency)}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${getPaymentStatusBadgeClass(p.status)}`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-500">
                        {new Date(p.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 text-right">
                        <Link
                          href={`/admin/events/${p.eventId}?tab=payments`}
                          className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                        >
                          Event Payments &rarr;
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <PaginationFooter meta={paymentsQuery.data?.meta} onPageChange={setPayPage} />
        </div>
      )}

      {/* GLOBAL NOTIFICATIONS TAB */}
      {activeTab === 'notifications' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-3">
            <select
              aria-label="Filter notifications by event"
              value={notifEventFilter}
              onChange={(e) => {
                setNotifEventFilter(e.target.value);
                setNotifPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All events &amp; platform notifications</option>
              {(eventOptionsQuery.data?.events ?? []).map((evt) => (
                <option key={evt.id} value={evt.id}>
                  {evt.title}
                </option>
              ))}
            </select>
            <input
              type="search"
              placeholder="Search email, subject, or type..."
              value={notifSearch}
              onChange={(e) => {
                setNotifSearch(e.target.value);
                setNotifPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
            <select
              aria-label="Filter notifications by status"
              value={notifStatusFilter}
              onChange={(e) => {
                setNotifStatusFilter(e.target.value as NotificationStatus | '');
                setNotifPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="">All statuses</option>
              <option value={NotificationStatus.SENT}>SENT</option>
              <option value={NotificationStatus.PENDING}>PENDING</option>
              <option value={NotificationStatus.FAILED}>FAILED</option>
            </select>
          </div>

          {globalNotificationsQuery.isLoading ? (
            <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
          ) : globalNotificationsQuery.isError ? (
            <p className="text-sm text-rose-700">Failed to load platform notifications.</p>
          ) : (globalNotificationsQuery.data?.notifications ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No notifications found.</p>
          ) : (
            <ul className="space-y-2.5">
              {(globalNotificationsQuery.data?.notifications ?? []).map((n) => (
                <li
                  key={n.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono font-semibold text-indigo-700">
                        {n.eventType}
                      </span>
                      <span className="font-semibold text-slate-900">{n.subject}</span>
                      {n.eventTitle && (
                        <Link
                          href={`/admin/events/${n.eventId}?tab=notifications`}
                          className="rounded bg-white px-2 py-0.5 font-medium text-indigo-600 hover:underline"
                        >
                          {n.eventTitle}
                        </Link>
                      )}
                    </div>
                    <span className="rounded-full bg-white px-2 py-0.5 font-semibold text-slate-700">
                      {n.status}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">
                    To: {n.userFullName ?? 'Customer'} ({n.recipientEmail}) ·{' '}
                    {new Date(n.createdAt).toLocaleString()}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <PaginationFooter
            meta={globalNotificationsQuery.data?.meta}
            onPageChange={setNotifPage}
          />
        </div>
      )}

      {confirmDeleteEvent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-delete-event-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 id="admin-delete-event-dialog-title" className="text-lg font-bold text-slate-900">
              Delete &ldquo;{confirmDeleteEvent.title}&rdquo;?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              This will immediately disable new bookings, automatically initiate refunds for all
              eligible paid customer bookings, notify affected customers, and permanently delete the
              event once all refunds settle. Historical booking, payment, and audit records are
              always preserved.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={deleteEventMutation.isPending}
                onClick={() => setConfirmDeleteEvent(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteEventMutation.isPending}
                onClick={() => deleteEventMutation.mutate(confirmDeleteEvent.id)}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deleteEventMutation.isPending ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
