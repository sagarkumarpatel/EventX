import {
  BookingStatus,
  EventStatus,
  PaymentStatus,
  UserRole,
  type AnalyticsOverviewDto,
  type BookingTrendPointDto,
  type EventPerformanceItemDto,
} from '@eventx/shared-types';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AnalyticsOverviewSection } from './analytics-overview-section';

const sampleOverview: AnalyticsOverviewDto = {
  filters: { from: null, to: null, eventId: null },
  generatedAt: '2026-12-11T10:00:00.000Z',
  users: {
    totalUsers: 24,
    activeUsers: 22,
    inactiveUsers: 2,
    byRole: {
      [UserRole.CUSTOMER]: 18,
      [UserRole.ORGANIZER]: 5,
      [UserRole.ADMIN]: 1,
    },
  },
  events: {
    totalEvents: 4,
    byStatus: {
      [EventStatus.DRAFT]: 1,
      [EventStatus.PUBLISHED]: 2,
      [EventStatus.CANCELLED]: 1,
    },
  },
  bookings: {
    totalBookings: 12,
    confirmedBookings: 9,
    pendingPaymentBookings: 1,
    cancelledBookings: 1,
    expiredBookings: 1,
    totalSeatsBooked: 18,
    byStatus: {
      [BookingStatus.PENDING_PAYMENT]: 1,
      [BookingStatus.CONFIRMED]: 9,
      [BookingStatus.REFUND_PENDING]: 0,
      [BookingStatus.CANCELLED]: 1,
      [BookingStatus.EXPIRED]: 1,
    },
  },
  revenue: {
    grossRevenueMinor: 100000,
    refundedMinor: 10000,
    netRevenueMinor: 90000,
    succeededCount: 9,
    failedCount: 2,
    refundedCount: 1,
    byCurrency: [
      {
        currency: 'USD',
        grossRevenueMinor: 100000,
        refundedMinor: 10000,
        netRevenueMinor: 90000,
        succeededCount: 9,
        refundedCount: 1,
      },
    ],
    byStatus: [
      { status: PaymentStatus.SUCCEEDED, count: 9, totalAmountMinor: 90000, refundedMinor: 0 },
      { status: PaymentStatus.REFUNDED, count: 1, totalAmountMinor: 10000, refundedMinor: 10000 },
    ],
  },
};

const sampleTrends: BookingTrendPointDto[] = [
  {
    date: '2026-12-10',
    totalBookings: 5,
    confirmedBookings: 4,
    pendingPaymentBookings: 0,
    cancelledBookings: 1,
    expiredBookings: 0,
    grossRevenueMinor: 40000,
    refundedMinor: 10000,
    netRevenueMinor: 30000,
  },
];

const samplePerf: EventPerformanceItemDto[] = [
  {
    eventId: 'evt-1',
    title: 'Cloud Scale Conf',
    slug: 'cloud-scale-conf',
    category: 'Tech',
    status: EventStatus.PUBLISHED,
    startsAt: '2026-12-22T09:00:00.000Z',
    endsAt: '2026-12-22T18:00:00.000Z',
    totalSeats: 100,
    availableSeats: 50,
    heldSeats: 5,
    bookedSeats: 45,
    blockedSeats: 0,
    occupancyRate: 0.45,
    confirmedBookings: 9,
    pendingPaymentBookings: 1,
    cancelledBookings: 1,
    expiredBookings: 0,
    grossRevenueMinor: 100000,
    refundedMinor: 10000,
    netRevenueMinor: 90000,
    currency: 'USD',
  },
];

describe('AnalyticsOverviewSection component', () => {
  it('renders loading and error states cleanly', () => {
    const onPageChange = vi.fn();
    const { rerender } = render(
      <AnalyticsOverviewSection
        isLoading={true}
        errorMessage={null}
        perfPage={1}
        onPerfPageChange={onPageChange}
      />,
    );
    expect(screen.getByLabelText('Platform analytics loading')).toBeInTheDocument();

    rerender(
      <AnalyticsOverviewSection
        isLoading={false}
        errorMessage="Unable to reach analytics API"
        perfPage={1}
        onPerfPageChange={onPageChange}
      />,
    );
    expect(screen.getByText('Unable to reach analytics API')).toBeInTheDocument();
  });

  it('renders KPI cards, trend bars, event occupancy table, and pagination', () => {
    const onPageChange = vi.fn();
    render(
      <AnalyticsOverviewSection
        overview={sampleOverview}
        trends={sampleTrends}
        eventPerformance={samplePerf}
        performanceMeta={{ page: 1, limit: 10, totalItems: 20, totalPages: 2 }}
        isLoading={false}
        errorMessage={null}
        perfPage={1}
        onPerfPageChange={onPageChange}
      />,
    );

    expect(screen.getAllByText('Net Revenue').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('$900.00').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/9 confirmed · 18 seats sold/)).toBeInTheDocument();
    expect(screen.getByText('2026-12-10')).toBeInTheDocument();
    expect(screen.getByText('Cloud Scale Conf')).toBeInTheDocument();
    expect(screen.getByText('45/100 (45%)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });
});
