import {
  BookingStatus,
  EventStatus,
  OrganizerApplicationStatus,
  PaymentStatus,
  UserRole,
} from '@eventx/shared-types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminManagementTabs } from './admin-management-tabs';

const mockFetchUsers = vi.fn();
const mockUpdateUser = vi.fn();
const mockFetchRequests = vi.fn();
const mockReviewRequest = vi.fn();
const mockFetchBookings = vi.fn();
const mockRefundPayment = vi.fn();

vi.mock('@/lib/admin-api', () => ({
  fetchAdminUsers: (...args: unknown[]) => mockFetchUsers(...args),
  updateAdminUser: (...args: unknown[]) => mockUpdateUser(...args),
  fetchAdminEvents: vi.fn().mockResolvedValue({ events: [] }),
  moderateAdminEvent: vi.fn(),
  deleteAdminEvent: vi.fn(),
  fetchAdminBookings: (...args: unknown[]) => mockFetchBookings(...args),
  fetchAdminAuditLogs: vi.fn().mockResolvedValue({ logs: [] }),
  fetchAdminCancellationRequests: vi.fn().mockResolvedValue({
    requests: [],
    meta: { page: 1, limit: 1, totalItems: 0, totalPages: 1 },
  }),
  reviewAdminCancellationRequest: vi.fn(),
  fetchAdminPayments: vi.fn().mockResolvedValue({
    payments: [],
    totals: {
      totalTransactions: 0,
      successfulCount: 0,
      grossCollectedMinor: 0,
      totalRefundedMinor: 0,
      netCollectedMinor: 0,
      refundPendingCount: 0,
      failedCount: 0,
      refundedCount: 0,
    },
  }),
  fetchAdminNotifications: vi.fn().mockResolvedValue({ notifications: [] }),
}));

vi.mock('@/lib/payments-api', () => ({
  refundPayment: (...args: unknown[]) => mockRefundPayment(...args),
}));

vi.mock('@/lib/organizer-applications-api', () => ({
  fetchAdminOrganizerApplications: (...args: unknown[]) => mockFetchRequests(...args),
  reviewAdminOrganizerApplication: (...args: unknown[]) => mockReviewRequest(...args),
}));

function renderTabs(onFeedback = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AdminManagementTabs
        currentAdminId="admin-1"
        selectedEventId=""
        fromDate=""
        toDate=""
        onFeedback={onFeedback}
      />
    </QueryClientProvider>,
  );
}

describe('AdminManagementTabs component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchUsers.mockImplementation(async (query?: { role?: UserRole }) => {
      if (query?.role === UserRole.ORGANIZER) {
        return {
          users: [
            {
              id: 'org-1',
              email: 'promoter@live.test',
              fullName: 'Verified Promoter',
              role: UserRole.ORGANIZER,
              isActive: true,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          meta: { page: 1, limit: 10, totalItems: 1, totalPages: 1 },
        };
      }
      return {
        users: [
          {
            id: 'cust-1',
            email: 'buyer@eventx.test',
            fullName: 'Ticket Buyer',
            role: UserRole.CUSTOMER,
            isActive: true,
            createdAt: '2026-12-02T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
          },
        ],
        meta: { page: 1, limit: 10, totalItems: 1, totalPages: 1 },
      };
    });

    mockFetchRequests.mockResolvedValue({
      applications: [
        {
          id: 'req-1',
          userId: 'cust-1',
          organizationName: 'Sunburn Events',
          businessEmail: 'team@sunburn.test',
          contactPhone: '+91 9876543210',
          city: 'Mumbai',
          websiteUrl: 'https://sunburn.test',
          taxOrBusinessId: 'GST123',
          eventCategory: 'Music',
          description: 'Hosting arena music concerts across Mumbai.',
          status: OrganizerApplicationStatus.PENDING,
          reviewedById: null,
          reviewNote: null,
          reviewedAt: null,
          createdAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z',
          applicant: {
            id: 'cust-1',
            email: 'buyer@eventx.test',
            fullName: 'Ticket Buyer',
            role: UserRole.CUSTOMER,
            isActive: true,
          },
          reviewedBy: null,
        },
      ],
      meta: { page: 1, limit: 10, totalItems: 1, totalPages: 1 },
    });

    mockReviewRequest.mockResolvedValue({
      id: 'req-1',
      organizationName: 'Sunburn Events',
      status: OrganizerApplicationStatus.APPROVED,
      applicant: {
        id: 'cust-1',
        email: 'buyer@eventx.test',
        fullName: 'Ticket Buyer',
        role: UserRole.ORGANIZER,
        isActive: true,
      },
    });
  });

  it('separates Customers, Organizer Requests, and Organizers tabs and supports approval', async () => {
    const onFeedback = vi.fn();
    renderTabs(onFeedback);

    // 1. Default Customers tab loads CUSTOMER-only accounts + shows pending alert banner
    await waitFor(() => expect(screen.getByText('buyer@eventx.test')).toBeInTheDocument());
    expect(mockFetchUsers).toHaveBeenCalledWith(
      expect.objectContaining({ role: UserRole.CUSTOMER }),
    );
    expect(screen.queryByText('promoter@live.test')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Review Requests' })).toBeInTheDocument(),
    );

    // 2. Click Review Requests banner button -> displays pending details & approves
    fireEvent.click(screen.getByRole('button', { name: 'Review Requests' }));
    await waitFor(() => expect(screen.getByText('Sunburn Events')).toBeInTheDocument());
    expect(screen.getByText('GST123')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve as Organizer' }));
    await waitFor(() =>
      expect(mockReviewRequest).toHaveBeenCalledWith('req-1', {
        decision: 'APPROVE',
        reviewNote: undefined,
      }),
    );
    expect(onFeedback).toHaveBeenCalledWith(expect.objectContaining({ type: 'ok' }));

    // 3. Switch to Organizers tab -> loads ORGANIZER-only accounts
    fireEvent.click(screen.getByRole('button', { name: 'Organizers' }));
    await waitFor(() => expect(screen.getByText('promoter@live.test')).toBeInTheDocument());
    expect(mockFetchUsers).toHaveBeenCalledWith(
      expect.objectContaining({ role: UserRole.ORGANIZER }),
    );
    expect(screen.getByRole('button', { name: 'Revoke Organizer' })).toBeInTheDocument();
    mockFetchBookings.mockResolvedValue({
      bookings: [
        {
          id: 'book-1',
          userId: 'cust-1',
          userEmail: 'buyer@eventx.test',
          userFullName: 'Ticket Buyer',
          eventId: 'evt-1',
          eventTitle: 'Cancelled Rock Show',
          eventSlug: 'cancelled-rock-show',
          eventStatus: EventStatus.CANCELLED,
          status: BookingStatus.CONFIRMED,
          totalMinor: 5000,
          currency: 'USD',
          itemCount: 2,
          latestPayment: {
            id: 'pay-1',
            status: PaymentStatus.SUCCEEDED,
            amountMinor: 5000,
            refundedMinor: 0,
            providerOrderId: 'ord-1',
          },
          expiresAt: '2026-12-12T00:00:00.000Z',
          confirmedAt: '2026-12-11T00:00:00.000Z',
          cancelledAt: null,
          createdAt: '2026-12-11T00:00:00.000Z',
        },
      ],
      meta: { page: 1, limit: 10, totalItems: 1, totalPages: 1 },
    });

    mockRefundPayment.mockResolvedValue({
      id: 'pay-1',
      status: PaymentStatus.REFUNDED,
      refundedMinor: 5000,
      currency: 'USD',
    });

    // 4. Switch to Bookings tab -> see paid customer on cancelled event & trigger Refund Customer
    fireEvent.click(screen.getByRole('button', { name: 'Bookings' }));
    await waitFor(() => expect(screen.getByText('Cancelled Rock Show')).toBeInTheDocument());
    expect(screen.getByText('EVENT CANCELLED')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refund Customer' }));
    await waitFor(() =>
      expect(mockRefundPayment).toHaveBeenCalledWith(
        'pay-1',
        'Event cancelled — admin refund to customer',
      ),
    );
  });
});
