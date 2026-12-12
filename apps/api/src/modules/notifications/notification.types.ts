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
    eventId: record.eventId ?? null,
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
    | 'event.cancelled'
    | 'payment.succeeded'
    | 'payment.failed'
    | 'payment.refunded'
    | 'payment.refund_failed'
    | 'organizer_application.approved'
    | 'organizer_application.rejected';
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

    case 'event.cancelled': {
      const total = formatMoney(params.payload.amountMinor, params.payload.currency);
      const refundStatus =
        typeof params.payload.refundStatus === 'string'
          ? params.payload.refundStatus
          : 'REFUND_PENDING';
      return {
        subject: `Event Cancelled${eventLabel}`,
        body: `${greeting}\n\nWe are sorry to inform you that the event${eventLabel} has been cancelled by the organizer.\n\nYour booking (${bookingId}) totaling ${total} has been preserved in your EventX booking history with refund status: ${refundStatus}. Once the payment gateway confirms the refund, you will receive a confirmation email.\n\nThank you for your patience.`,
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

    case 'payment.refund_failed': {
      const amount = formatMoney(params.payload.amountMinor, params.payload.currency);
      const reason =
        typeof params.payload.reason === 'string' && params.payload.reason.length > 0
          ? params.payload.reason
          : 'The payment gateway was temporarily unavailable.';
      return {
        subject: `Refund Pending Retry (${amount})${eventLabel}`,
        body: `${greeting}\n\nWe attempted to process your refund (${paymentId}) of ${amount} for booking ${bookingId}${eventLabel}, but encountered a gateway issue: ${reason}\n\nYour booking and payment records remain preserved, and our team will retry the refund safely.`,
      };
    }

    case 'organizer_application.approved': {
      const orgName =
        typeof params.payload.organizationName === 'string' &&
        params.payload.organizationName.length > 0
          ? params.payload.organizationName
          : 'your organization';
      const note =
        typeof params.payload.reviewNote === 'string' && params.payload.reviewNote.length > 0
          ? `\n\nReviewer note: ${params.payload.reviewNote}`
          : '';
      return {
        subject: `Organizer Application Approved (${orgName})`,
        body: `${greeting}\n\nGreat news! Your EventX organizer onboarding request for "${orgName}" has been approved. Your account now has ORGANIZER access to create venues, configure seating layouts, and publish events.${note}\n\nWelcome to EventX Partners.`,
      };
    }

    case 'organizer_application.rejected': {
      const orgName =
        typeof params.payload.organizationName === 'string' &&
        params.payload.organizationName.length > 0
          ? params.payload.organizationName
          : 'your organization';
      const reason =
        typeof params.payload.reviewNote === 'string' && params.payload.reviewNote.length > 0
          ? params.payload.reviewNote
          : 'Additional verification details are required.';
      return {
        subject: `Organizer Application Update (${orgName})`,
        body: `${greeting}\n\nYour EventX organizer onboarding request for "${orgName}" was not approved at this time.\n\nReason: ${reason}\n\nYou can update your organization details and submit a new application from your EventX profile.`,
      };
    }
  }
}
