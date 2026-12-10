import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ApiEnv } from '@barber/configuration';
import { ERROR_CODES } from '@barber/shared-types';
import { LoginInput, ResetPasswordInput, SendOtpInput, VerifyOtpInput } from '@barber/validation';
import { RequestMeta, UserPrincipal } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { ENV } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';
import { TenantDb } from '../../database/tenant-db.service';
import { OtpService } from './otp.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

export const LOCKOUT = { maxFailures: 5, lockMs: 15 * 60_000 } as const;

type UserRow = { id: string; full_name: string; phone_normalized: string; email: string | null; preferred_language: string; phone_verified_at: Date | null; platform_role_id: string | null; created_at: Date };

export function publicUser(u: UserRow) {
  return {
    id: u.id,
    full_name: u.full_name,
    phone: u.phone_normalized,
    email: u.email,
    preferred_language: u.preferred_language,
    phone_verified: !!u.phone_verified_at,
    is_platform_admin: !!u.platform_role_id,
    created_at: u.created_at,
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly otp: OtpService,
    @Inject(ENV) private readonly env: ApiEnv,
  ) {}

  async sendOtp(input: SendOtpInput, meta: RequestMeta): Promise<{ sent: true; expires_in_seconds: number; demo_code?: string }> {
    const exists = !!(await this.prisma.users.findUnique({ where: { phone_normalized: input.phone }, select: { id: true } }));
    const deliver = input.purpose === 'register' ? !exists : exists;
    const code = await this.otp.sendUserOtp(input.phone, input.purpose, meta.ip, deliver);
    // Demo servers have no SMS gateway: the app shows the code it would have texted.
    return { sent: true, expires_in_seconds: 300, ...(this.env.DEMO_MODE && code ? { demo_code: code } : {}) };
  }

  async verifyOtp(input: VerifyOtpInput, meta: RequestMeta) {
    const { verificationToken } = await this.otp.verifyUserOtp(input.phone, input.purpose, input.code);
    if (input.purpose === 'login' || input.purpose === 'verify_phone') {
      const user = await this.prisma.users.findUnique({ where: { phone_normalized: input.phone } });
      if (!user || user.status !== 'active') throw AppError.unauthenticated('Account not found or disabled', ERROR_CODES.INVALID_CREDENTIALS);
      const updated = await this.prisma.users.update({
        where: { id: user.id },
        data: { phone_verified_at: user.phone_verified_at ?? new Date(), ...(input.purpose === 'login' ? { last_login_at: new Date(), failed_login_attempts: 0, locked_until: null } : {}) },
      });
      if (input.purpose === 'verify_phone') return { verified: true };
      const { session_id: _s, ...tokens } = await this.tokens.createUserSession(user.id, meta);
      return { user: publicUser(updated), tokens, salons: await this.memberships(user.id) };
    }
    return { verification_token: verificationToken, expires_in_seconds: 900 };
  }

  async login(input: LoginInput, meta: RequestMeta) {
    const user = await this.prisma.users.findUnique({ where: { phone_normalized: input.phone } });
    if (user?.locked_until && user.locked_until > new Date()) {
      throw new AppError(HttpStatus.LOCKED, ERROR_CODES.ACCOUNT_LOCKED, 'Account temporarily locked after failed attempts', {
        locked_until: user.locked_until,
      });
    }
    const ok = await this.passwords.verify(user?.password_hash, input.password);
    if (!user || !ok || user.status !== 'active') {
      if (user) {
        const failures = user.failed_login_attempts + 1;
        await this.prisma.users.update({
          where: { id: user.id },
          data: failures >= LOCKOUT.maxFailures
            ? { failed_login_attempts: 0, locked_until: new Date(Date.now() + LOCKOUT.lockMs) }
            : { failed_login_attempts: failures },
        });
      }
      throw AppError.unauthenticated('Invalid phone or password', ERROR_CODES.INVALID_CREDENTIALS);
    }
    const updated = await this.prisma.users.update({
      where: { id: user.id },
      data: { failed_login_attempts: 0, locked_until: null, last_login_at: new Date() },
    });
    const { session_id: _s, ...tokens } = await this.tokens.createUserSession(user.id, meta);
    return { user: publicUser(updated), tokens, salons: await this.memberships(user.id) };
  }

  refresh(refreshToken: string, meta: RequestMeta) {
    return this.tokens.rotateUserSession(refreshToken, meta);
  }

  async logout(principal: UserPrincipal): Promise<{ logged_out: true }> {
    await this.tokens.revokeUserSessionById(principal.sessionId, 'logout');
    return { logged_out: true };
  }

  async resetPassword(input: ResetPasswordInput): Promise<{ reset: true }> {
    await this.otp.consumeVerificationToken(input.phone, 'reset_password', input.phone_verification_token);
    const user = await this.prisma.users.findUnique({ where: { phone_normalized: input.phone } });
    if (!user) throw AppError.notFound('User');
    await this.prisma.$transaction([
      this.prisma.users.update({
        where: { id: user.id },
        data: { password_hash: await this.passwords.hash(input.new_password), failed_login_attempts: 0, locked_until: null },
      }),
      this.prisma.user_sessions.updateMany({
        where: { user_id: user.id, revoked_at: null },
        data: { revoked_at: new Date(), revoked_reason: 'password_reset' },
      }),
    ]);
    return { reset: true };
  }

  async me(principal: UserPrincipal) {
    const user = await this.prisma.users.findUniqueOrThrow({ where: { id: principal.userId } });
    return { user: publicUser(user), salons: await this.memberships(user.id) };
  }

  /** Salons the user belongs to, with role and permission codes. */
  async memberships(userId: string) {
    const rows = await this.db.run({ userId }, (tx) =>
      tx.user_salon_roles.findMany({
        where: { user_id: userId, is_active: true },
        include: { salons: true, roles: { include: { role_permissions: { include: { permissions: true } } } } },
        orderBy: { created_at: 'asc' },
      }),
    );
    return rows.map((r) => ({
      salon_id: r.salon_id,
      salon_name: r.salons.name,
      salon_status: r.salons.status,
      role: r.roles.code,
      branch_id: r.branch_id,
      permissions: r.roles.role_permissions.map((rp) => rp.permissions.code).sort(),
    }));
  }
}
