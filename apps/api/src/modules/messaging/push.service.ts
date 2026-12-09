import { Inject, Injectable, Logger } from '@nestjs/common';
import { ApiEnv } from '@barber/configuration';
import type { App } from 'firebase-admin/app';
import { ENV } from '../../config/env';

export interface PushPayload { title: string; body: string; data?: Record<string, string> }
export interface PushResult { token: string; ok: boolean; invalidToken: boolean; error?: string; messageId?: string }
export interface SentPush extends PushPayload { token: string; sentAt: Date }

const INVALID_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument']);

/**
 * Push delivery. Drivers:
 *  - log: keeps messages in memory and logs them (development/test only; refused in production)
 *  - fcm: Firebase Cloud Messaging via firebase-admin, credentials from FCM_SERVICE_ACCOUNT_BASE64
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger('Push');
  private readonly outbox: SentPush[] = [];
  private app: App | null = null;

  constructor(@Inject(ENV) private readonly env: ApiEnv) {}

  get provider(): string {
    return this.env.PUSH_DRIVER;
  }

  sentMessages(): readonly SentPush[] {
    return this.outbox;
  }

  private async fcm() {
    const { initializeApp, cert, getApps } = await import('firebase-admin/app');
    const { getMessaging } = await import('firebase-admin/messaging');
    if (!this.app) {
      const json = JSON.parse(Buffer.from(this.env.FCM_SERVICE_ACCOUNT_BASE64!, 'base64').toString('utf8'));
      this.app = getApps().find((a) => a.name === 'barber-push') ?? initializeApp({ credential: cert(json) }, 'barber-push');
    }
    return getMessaging(this.app);
  }

  async send(tokens: string[], payload: PushPayload): Promise<PushResult[]> {
    if (!tokens.length) return [];
    if (this.env.PUSH_DRIVER === 'log') {
      for (const token of tokens) this.outbox.push({ token, ...payload, sentAt: new Date() });
      while (this.outbox.length > 1000) this.outbox.shift();
      if (this.env.NODE_ENV !== 'test') this.logger.log(`[log-push] ${tokens.length} device(s): ${payload.title}`);
      return tokens.map((token) => ({ token, ok: true, invalidToken: false, messageId: `log-${Date.now()}` }));
    }
    const messaging = await this.fcm();
    const res = await messaging.sendEachForMulticast({
      tokens, notification: { title: payload.title, body: payload.body }, data: payload.data ?? {},
      android: { priority: 'high' }, apns: { payload: { aps: { sound: 'default' } } },
    });
    return res.responses.map((r, i) => ({
      token: tokens[i], ok: r.success, messageId: r.messageId,
      invalidToken: !r.success && INVALID_TOKEN_CODES.has(r.error?.code ?? ''), error: r.error?.message,
    }));
  }
}
