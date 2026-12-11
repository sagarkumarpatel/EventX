import type { BookingStatus, EventStatus, PaymentStatus, UserRole } from './enums';

export interface AnalyticsFilterQueryDto {
  from?: string;
  to?: string;
  eventId?: string;
}

export interface AppliedAnalyticsFiltersDto {
  from: string | null;
  to: string | null;
  eventId: string | null;
}

export interface UserStatisticsDto {
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  byRole: Record<UserRole, number>;
}

export interface EventStatisticsDto {
  totalEvents: number;
  byStatus: Record<EventStatus, number>;
}

export interface BookingStatisticsDto {
  totalBookings: number;
  confirmedBookings: number;
  pendingPaymentBookings: number;
  cancelledBookings: number;
  expiredBookings: number;
  totalSeatsBooked: number;
  byStatus: Record<BookingStatus, number>;
}

export interface PaymentStatusSummaryDto {
  status: PaymentStatus;
  count: number;
  totalAmountMinor: number;
  refundedMinor: number;
}

export interface CurrencyRevenueSummaryDto {
  currency: string;
  grossRevenueMinor: number;
  refundedMinor: number;
  netRevenueMinor: number;
  succeededCount: number;
  refundedCount: number;
}

export interface RevenueSummaryDto {
  grossRevenueMinor: number;
  refundedMinor: number;
  netRevenueMinor: number;
  succeededCount: number;
  failedCount: number;
  refundedCount: number;
  byCurrency: CurrencyRevenueSummaryDto[];
  byStatus: PaymentStatusSummaryDto[];
}

export interface AnalyticsOverviewDto {
  filters: AppliedAnalyticsFiltersDto;
  generatedAt: string;
  users: UserStatisticsDto;
  events: EventStatisticsDto;
  bookings: BookingStatisticsDto;
  revenue: RevenueSummaryDto;
}

export interface BookingTrendPointDto {
  date: string;
  totalBookings: number;
  confirmedBookings: number;
  pendingPaymentBookings: number;
  cancelledBookings: number;
  expiredBookings: number;
  grossRevenueMinor: number;
  refundedMinor: number;
  netRevenueMinor: number;
}

export interface BookingTrendsResponseDto {
  filters: AppliedAnalyticsFiltersDto;
  points: BookingTrendPointDto[];
}

export interface EventPerformanceQueryDto extends AnalyticsFilterQueryDto {
  page?: number;
  limit?: number;
}

export interface EventPerformanceItemDto {
  eventId: string;
  title: string;
  slug: string;
  category: string;
  status: EventStatus;
  startsAt: string;
  endsAt: string;
  totalSeats: number;
  availableSeats: number;
  heldSeats: number;
  bookedSeats: number;
  blockedSeats: number;
  occupancyRate: number;
  confirmedBookings: number;
  pendingPaymentBookings: number;
  cancelledBookings: number;
  expiredBookings: number;
  grossRevenueMinor: number;
  refundedMinor: number;
  netRevenueMinor: number;
  currency: string | null;
}

export interface EventPerformanceResponseDto {
  filters: AppliedAnalyticsFiltersDto;
  items: EventPerformanceItemDto[];
}
