import type {
  NotificationChannel,
  NotificationDto,
  NotificationStatus,
} from '@eventx/shared-types';
import type { Notification as PrismaNotification } from '../../generated/prisma';

export function toNotificationDto(record: PrismaNotification): NotificationDto {
  return {
    id: record.id,
    outboxEventId: record.outboxEventId,
    userId: record.userId,
    recipientEmail: record.recipientEmail,
    eventType: record.eventType,
    channel: record.channel as unknown as NotificationChannel,
    subject: record.subject,
    body: record.body,
    status: record.status as unknown as NotificationStatus,
    attemptCount: record.attemptCount,
    errorMessage: record.errorMessage,
    sentAt: record.sentAt ? record.sentAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
  };
}

export class NonRetryableNotificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableNotificationError';
  }
}

export interface RenderedEmailContent {
  subject: string;
  body: string;
}

function formatMoney(amountMinor: unknown, currency: unknown): string {
  const minor = typeof amountMinor === 'number' && Number.isFinite(amountMinor) ? amountMinor : 0;
  const code = typeof currency === 'string' && currency.trim().length > 0 ? currency : 'USD';
  return `${(minor / 100).toFixed(2)} ${code}`;
}

export function renderDomainNotificationEmail(params: {
  eventType:
    | 'booking.confirmed'
    | 'booking.expired'
    | 'payment.succeeded'
    | 'payment.failed'
    | 'payment.refunded';
  recipientName: string;
  eventTitle?: string | null;
  payload: Record<string, unknown>;
}): RenderedEmailContent {
  const greeting = `Hello ${params.recipientName || 'Customer'},`;
  const eventLabel = params.eventTitle ? ` for "${params.eventTitle}"` : '';
  const bookingId = typeof params.payload.bookingId === 'string' ? params.payload.bookingId : 'N/A';
  const paymentId = typeof params.payload.paymentId === 'string' ? params.payload.paymentId : 'N/A';

  switch (params.eventType) {
    case 'booking.confirmed': {
      const seatCount = typeof params.payload.seatCount === 'number' ? params.payload.seatCount : 1;
      const total = formatMoney(params.payload.totalMinor, params.payload.currency);
      const recoveredNote =
        params.payload.lateRecovered === true
          ? ' Your late payment arrived while your seats were still available, so we recovered and confirmed your reservation.'
          : '';
      return {
        subject: `Booking Confirmed${eventLabel}`,
        body: `${greeting}\n\nYour booking (${bookingId})${eventLabel} for ${seatCount} seat(s) totaling ${total} is now confirmed.${recoveredNote}\n\nThank you for booking with EventX.`,
      };
    }

    case 'booking.expired': {
      const total = formatMoney(params.payload.totalMinor, params.payload.currency);
      return {
        subject: `Reservation Expired${eventLabel}`,
        body: `${greeting}\n\nYour temporary seat reservation (${bookingId})${eventLabel} totaling ${total} expired before payment completed, and the held seats have been released back to inventory.\n\nIf you still wish to attend, please start a new booking on EventX.`,
      };
    }

    case 'payment.succeeded': {
      const amount = formatMoney(params.payload.amountMinor, params.payload.currency);
      return {
        subject: `Payment Receipt (${amount})${eventLabel}`,
        body: `${greeting}\n\nWe received your payment (${paymentId}) of ${amount} for booking ${bookingId}${eventLabel}.\n\nThank you for using EventX.`,
      };
    }

    case 'payment.failed': {
      const amount = formatMoney(params.payload.amountMinor, params.payload.currency);
      const reason =
        typeof params.payload.reason === 'string' && params.payload.reason.length > 0
          ? params.payload.reason
          : 'The payment provider declined the charge.';
      return {
        subject: `Payment Failed${eventLabel}`,
        body: `${greeting}\n\nYour payment (${paymentId}) of ${amount} for booking ${bookingId}${eventLabel} could not be completed. Reason: ${reason}\n\nIf your hold has not expired yet, you can retry checkout from your EventX bookings page.`,
      };
    }

    case 'payment.refunded': {
      const amount = formatMoney(params.payload.refundedMinor, params.payload.currency);
      const reason =
        typeof params.payload.reason === 'string' && params.payload.reason.length > 0
          ? params.payload.reason
          : 'Refund processed';
      const lateNote =
        params.payload.action === 'LATE_PAYMENT_AUTO_REFUNDED'
          ? ' Because your reservation had already expired and the seats were no longer available, an automatic refund was issued.'
          : '';
      return {
        subject: `Refund Issued (${amount})${eventLabel}`,
        body: `${greeting}\n\nA refund of ${amount} for payment ${paymentId} (booking ${bookingId}${eventLabel}) has been issued. Reason: ${reason}.${lateNote}\n\nPlease allow a few business days for the funds to appear on your statement.`,
      };
    }
  }
}
