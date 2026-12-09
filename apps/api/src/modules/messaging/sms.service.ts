import { Inject, Injectable, Logger } from '@nestjs/common';
import { ApiEnv } from '@barber/configuration';
import { ENV } from '../../config/env';

export interface SmsMessage {
  to: string;
  body: string;
  sentAt: Date;
}

/**
 * SMS delivery. Drivers:
 *  - console: logs the message and keeps it in memory (development/test only;
 *    refused in production by env validation)
 *  - http:    POSTs { to, body, sender } with an API key to SMS_HTTP_URL. Point
 *    it at the chosen Egyptian SMS gateway (or a small adapter in front of it).
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger('SMS');
  private readonly outbox: SmsMessage[] = [];

  constructor(@Inject(ENV) private readonly env: ApiEnv) {}

  async send(to: string, body: string): Promise<void> {
    if (this.env.SMS_DRIVER === 'console') {
      this.outbox.push({ to, body, sentAt: new Date() });
      if (this.outbox.length > 500) this.outbox.shift();
      if (this.env.NODE_ENV !== 'test') this.logger.log(`[console-sms] to=${to} body="${body}"`);
      return;
    }
    const res = await fetch(this.env.SMS_HTTP_URL!, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.env.SMS_HTTP_API_KEY}` },
      body: JSON.stringify({ to, body, sender: this.env.SMS_SENDER_ID }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      this.logger.error(`SMS gateway returned ${res.status}`);
      throw new Error('SMS delivery failed');
    }
  }

  /** Development/test only: messages captured by the console driver. */
  sentMessages(): readonly SmsMessage[] {
    if (this.env.SMS_DRIVER !== 'console') return [];
    return this.outbox;
  }
}
