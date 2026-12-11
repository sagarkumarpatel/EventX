import { NotificationStatus } from '@eventx/shared-types';
import { describe, expect, it } from 'vitest';
import {
  buildNotificationsQueryString,
  formatNotificationEventType,
  getNotificationStatusBadgeClass,
} from './notifications-api';

describe('notifications API helpers', () => {
  it('builds query strings omitting undefined filters', () => {
    expect(buildNotificationsQueryString()).toBe('');
    expect(buildNotificationsQueryString({})).toBe('');
    expect(
      buildNotificationsQueryString({
        status: NotificationStatus.SENT,
        page: 2,
        limit: 15,
      }),
    ).toBe('?status=SENT&page=2&limit=15');
  });

  it('maps notification statuses to distinct visual classes and formats event types', () => {
    expect(getNotificationStatusBadgeClass(NotificationStatus.SENT)).toContain('emerald');
    expect(getNotificationStatusBadgeClass(NotificationStatus.PENDING)).toContain('amber');
    expect(getNotificationStatusBadgeClass(NotificationStatus.FAILED)).toContain('rose');

    expect(formatNotificationEventType('booking.confirmed')).toBe('Booking Confirmed');
    expect(formatNotificationEventType('booking.expired')).toBe('Reservation Expired');
    expect(formatNotificationEventType('payment.succeeded')).toBe('Payment Succeeded');
    expect(formatNotificationEventType('payment.failed')).toBe('Payment Failed');
    expect(formatNotificationEventType('payment.refunded')).toBe('Payment Refunded');
    expect(formatNotificationEventType('ticket.transferred')).toBe('Ticket Transferred');
  });
});
