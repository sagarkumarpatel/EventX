export interface EmailMessage {
  notificationId: string;
  outboxEventId: string;
  eventType: string;
  to: string;
  subject: string;
  body: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}
