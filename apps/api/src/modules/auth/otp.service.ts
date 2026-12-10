import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ApiEnv } from '@barber/configuration';
import { ERROR_CODES } from '@barber/shared-types';
import { otp_purpose } from '@prisma/client';
import { ENV } from '../../config/env';
import { AppError } from '../../common/errors/app-error';
import { hmacSha256, randomDigits, randomToken, safeEqualHex } from '../../common/utils/crypto';
import { PrismaService } from '../../database/prisma.service';
import { Tx } from '../../database/tenant-db.service';
import { SmsService } from '../messaging/sms.service';

export const OTP_POLICY = {
  length: 6,
  ttlMs: 5 * 60_000,
  maxAttempts: 5,
  resendCooldownMs: 60_000,
  maxPerHour: 5,
  verificationTokenTtlMs: 15 * 60_000,
} as const;

const MESSAGES: Record<string, (code: string) => string> = {
  register: (c) => `كود التحقق الخاص بك: ${c}\nYour verification code: ${c}`,
  login: (c) => `كود الدخول: ${c}\nYour login code: ${c}`,
  reset_password: (c) => `كود إعادة تعيين كلمة المرور: ${c}\nPassword reset code: ${c}`,
  verify_phone: (c) => `كود التحقق: ${c}\nVerification code: ${c}`,
  customer: (c) => `كود الدخول: ${c}\nYour login code: ${c}`,
};

/**
 * OTP lifecycle (BR-A-2): codes are stored as HMAC hashes, expire after 5 minutes,
 * allow 5 attempts, are single-use, rate limited per phone.
 */
@Injectable()
export class OtpService {
  constructor(
    @Inject(ENV) private readonly env: ApiEnv,
    private readonly prisma: PrismaService,
    private readonly sms: SmsService,
  ) {}

  private hashCode(scope: string, phone: string, code: string): string {
    return hmacSha256(this.env.OTP_HMAC_SECRET, `${scope}|${phone}|${code}`);
  }

  private assertRate(recent: { created_at: Date }[]): void {
    const now = Date.now();
    if (recent[0] && now - recent[0].created_at.getTime() < OTP_POLICY.resendCooldownMs) {
      throw new AppError(HttpStatus.TOO_MANY_REQUESTS, ERROR_CODES.OTP_RESEND_TOO_SOON, 'Please wait before requesting a new code', {
        retry_after_seconds: Math.ceil((OTP_POLICY.resendCooldownMs - (now - recent[0].created_at.getTime())) / 1000),
      });
    }
    if (recent.filter((r) => now - r.created_at.getTime() < 3_600_000).length >= OTP_POLICY.maxPerHour) {
      throw new AppError(HttpStatus.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED, 'Too many codes requested, try again later');
    }
  }

  /* ---------------------------------------------------------------- business users */

  /** Returns the code when it was delivered (demo servers show it in the app), otherwise null. */
  async sendUserOtp(phone: string, purpose: otp_purpose, ip?: string, deliver = true): Promise<string | null> {
    const recent = await this.prisma.otp_verifications.findMany({
      where: { phone_normalized: phone, purpose, created_at: { gt: new Date(Date.now() - 3_600_000) } },
      orderBy: { created_at: 'desc' },
      take: OTP_POLICY.maxPerHour,
    });
    this.assertRate(recent);
    const code = randomDigits(OTP_POLICY.length);
    await this.prisma.otp_verifications.create({
      data: {
        phone_normalized: phone,
        purpose,
        code_hash: this.hashCode(`user:${purpose}`, phone, code),
        max_attempts: OTP_POLICY.maxAttempts,
        expires_at: new Date(Date.now() + OTP_POLICY.ttlMs),
        ip_address: ip?.replace(/^::ffff:/, '') ?? null,
      },
    });
    // `deliver=false` keeps response timing/shape identical for unknown accounts
    // without sending SMS to numbers that have no account (anti-enumeration).
    if (!deliver) return null;
    await this.sms.send(phone, MESSAGES[purpose](code));
    return code;
  }

  /** Verifies the code; returns a one-time verification token for follow-up calls. */
  async verifyUserOtp(phone: string, purpose: otp_purpose, code: string): Promise<{ verificationToken: string; otpId: string }> {
    const otp = await this.prisma.otp_verifications.findFirst({
      where: { phone_normalized: phone, purpose, consumed_at: null },
      orderBy: { created_at: 'desc' },
    });
    if (!otp || otp.expires_at <= new Date()) {
      throw AppError.unprocessable(ERROR_CODES.OTP_EXPIRED, 'The code has expired, request a new one');
    }
    // atomic attempt counting: concurrent guesses cannot exceed max_attempts
    const counted = await this.prisma.$queryRaw<{ attempts: number }[]>`
      UPDATE otp_verifications SET attempts = attempts + 1
       WHERE id = ${otp.id}::uuid AND attempts < max_attempts AND consumed_at IS NULL
       RETURNING attempts`;
    if (counted.length === 0) {
      throw AppError.unprocessable(ERROR_CODES.OTP_TOO_MANY_ATTEMPTS, 'Too many wrong attempts, request a new code');
    }
    if (!safeEqualHex(otp.code_hash, this.hashCode(`user:${purpose}`, phone, code))) {
      throw AppError.unprocessable(ERROR_CODES.OTP_INVALID, 'The code is incorrect');
    }
    const verificationToken = randomToken(32);
    const consumed = await this.prisma.otp_verifications.updateMany({
      where: { id: otp.id, consumed_at: null },
      data: { consumed_at: new Date(), verification_token_hash: this.hashCode('vt', phone, verificationToken) },
    });
    if (consumed.count !== 1) throw AppError.unprocessable(ERROR_CODES.OTP_INVALID, 'The code was already used');
    return { verificationToken, otpId: otp.id };
  }

  /** Consumes a verification token issued by verifyUserOtp (single use, 15 minutes). */
  async consumeVerificationToken(phone: string, purpose: otp_purpose, token: string): Promise<void> {
    const hash = this.hashCode('vt', phone, token);
    const res = await this.prisma.otp_verifications.updateMany({
      where: {
        verification_token_hash: hash,
        phone_normalized: phone,
        purpose,
        consumed_at: { gt: new Date(Date.now() - OTP_POLICY.verificationTokenTtlMs) },
      },
      data: { verification_token_hash: null },
    });
    if (res.count !== 1) {
      throw AppError.unprocessable(ERROR_CODES.OTP_INVALID, 'Phone verification is missing or expired, verify the phone again');
    }
  }

  /* ---------------------------------------------------------------- customers (tenant scoped) */

  async sendCustomerOtp(tx: Tx, salonId: string, phone: string, ip?: string): Promise<string> {
    const recent = await tx.customer_otp_verifications.findMany({
      where: { salon_id: salonId, phone_normalized: phone, created_at: { gt: new Date(Date.now() - 3_600_000) } },
      orderBy: { created_at: 'desc' },
      take: OTP_POLICY.maxPerHour,
    });
    this.assertRate(recent);
    const code = randomDigits(OTP_POLICY.length);
    await tx.customer_otp_verifications.create({
      data: {
        salon_id: salonId,
        phone_normalized: phone,
        code_hash: this.hashCode(`customer:${salonId}`, phone, code),
        max_attempts: OTP_POLICY.maxAttempts,
        expires_at: new Date(Date.now() + OTP_POLICY.ttlMs),
        ip_address: ip?.replace(/^::ffff:/, '') ?? null,
      },
    });
    return code;
  }

  async deliverCustomerOtp(phone: string, code: string): Promise<void> {
    await this.sms.send(phone, MESSAGES.customer(code));
  }

  /** Returns an error code instead of throwing so the attempt counter commits. */
  /**
   * Checks a customer OTP. With `consume = false` a correct code stays usable (attempts are
   * still counted): used when a new customer must first supply their name.
   */
  async verifyCustomerOtp(tx: Tx, salonId: string, phone: string, code: string, consume = true): Promise<null | string> {
    const otp = await tx.customer_otp_verifications.findFirst({
      where: { salon_id: salonId, phone_normalized: phone, consumed_at: null },
      orderBy: { created_at: 'desc' },
    });
    if (!otp || otp.expires_at <= new Date()) return ERROR_CODES.OTP_EXPIRED;
    const counted = await tx.$queryRaw<{ attempts: number }[]>`
      UPDATE customer_otp_verifications SET attempts = attempts + 1
       WHERE id = ${otp.id}::uuid AND attempts < max_attempts AND consumed_at IS NULL
       RETURNING attempts`;
    if (counted.length === 0) return ERROR_CODES.OTP_TOO_MANY_ATTEMPTS;
    if (!safeEqualHex(otp.code_hash, this.hashCode(`customer:${salonId}`, phone, code))) return ERROR_CODES.OTP_INVALID;
    if (!consume) return null;
    const consumed = await tx.customer_otp_verifications.updateMany({
      where: { id: otp.id, consumed_at: null },
      data: { consumed_at: new Date() },
    });
    return consumed.count === 1 ? null : ERROR_CODES.OTP_INVALID;
  }
}
