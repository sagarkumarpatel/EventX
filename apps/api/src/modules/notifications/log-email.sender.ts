import type { Logger } from 'pino';
import type { EmailMessage, EmailSender } from './email-sender.interface';

export class LogEmailSender implements EmailSender {
  constructor(private readonly logger: Logger) {}

  public async send(message: EmailMessage): Promise<void> {
    this.logger.info(
      {
        channel: 'EMAIL',
        notificationId: message.notificationId,
        outboxEventId: message.outboxEventId,
        eventType: message.eventType,
        recipientEmail: message.to,
        subject: message.subject,
      },
      'Dispatched transactional notification email',
    );
  }
}
