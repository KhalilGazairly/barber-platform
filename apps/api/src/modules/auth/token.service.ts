import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiEnv } from '@barber/configuration';
import { ERROR_CODES } from '@barber/shared-types';
import { randomUUID } from 'crypto';
import { ENV } from '../../config/env';
import { RequestMeta } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { hmacSha256, randomToken } from '../../common/utils/crypto';
import { PrismaService } from '../../database/prisma.service';
import { TenantDb, Tx } from '../../database/tenant-db.service';

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: 'Bearer';
  expires_in: number;
}

export interface UserAccessClaims { sub: string; sid: string; typ: 'user' }
export interface CustomerAccessClaims { sub: string; sid: string; salon: string; typ: 'customer' }

/**
 * Access tokens: short-lived JWT bound to a session id.
 * Refresh tokens: opaque random strings, stored only as HMAC hashes, rotated on
 * every use. Re-using a rotated token revokes the whole token family.
 */
@Injectable()
export class TokenService {
  constructor(
    @Inject(ENV) private readonly env: ApiEnv,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
  ) {}

  private hashRefresh(token: string): string {
    return hmacSha256(this.env.REFRESH_TOKEN_HMAC_SECRET, token);
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  }

  /* ------------------------------------------------------------ users */

  async createUserSession(userId: string, meta: RequestMeta, familyId: string = randomUUID(), client: Tx | PrismaService = this.prisma): Promise<TokenPair & { session_id: string }> {
    const refresh = randomToken();
    const session = await client.user_sessions.create({
      data: {
        user_id: userId,
        family_id: familyId,
        refresh_token_hash: this.hashRefresh(refresh),
        user_agent: meta.userAgent?.slice(0, 300) ?? null,
        ip_address: meta.ip?.replace(/^::ffff:/, '') ?? null,
        expires_at: this.refreshExpiry(),
      },
    });
    return { ...this.userPair(userId, session.id, refresh), session_id: session.id };
  }

  private userPair(userId: string, sessionId: string, refresh: string): TokenPair {
    const claims: UserAccessClaims = { sub: userId, sid: sessionId, typ: 'user' };
    return {
      access_token: this.jwt.sign(claims, { secret: this.env.JWT_ACCESS_SECRET, expiresIn: this.env.JWT_ACCESS_TTL_SECONDS }),
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: this.env.JWT_ACCESS_TTL_SECONDS,
    };
  }

  async rotateUserSession(refreshToken: string, meta: RequestMeta): Promise<TokenPair> {
    const hash = this.hashRefresh(refreshToken);
    const session = await this.prisma.user_sessions.findUnique({ where: { refresh_token_hash: hash } });
    if (!session) throw AppError.unauthenticated('Invalid refresh token');
    if (session.revoked_at || session.rotated_at) {
      await this.revokeUserFamily(session.family_id, 'refresh_token_reuse');
      throw AppError.unauthenticated('Refresh token was already used; all sessions of this login were revoked', ERROR_CODES.TOKEN_REUSED);
    }
    if (session.expires_at <= new Date()) throw AppError.unauthenticated('Refresh token expired');
    const user = await this.prisma.users.findUnique({ where: { id: session.user_id } });
    if (!user || user.status !== 'active') throw AppError.unauthenticated('Account disabled');

    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.user_sessions.updateMany({
        where: { id: session.id, rotated_at: null, revoked_at: null },
        data: { rotated_at: new Date(), last_used_at: new Date() },
      });
      if (claimed.count !== 1) {
        throw AppError.unauthenticated('Refresh token was already used', ERROR_CODES.TOKEN_REUSED);
      }
      const next = await this.createUserSession(session.user_id, meta, session.family_id, tx);
      await tx.user_sessions.update({ where: { id: session.id }, data: { replaced_by_id: next.session_id } });
      const { session_id: _sid, ...pair } = next;
      return pair;
    });
  }

  async revokeUserFamily(familyId: string, reason: string): Promise<void> {
    await this.prisma.user_sessions.updateMany({
      where: { family_id: familyId, revoked_at: null },
      data: { revoked_at: new Date(), revoked_reason: reason },
    });
  }

  async revokeUserSessionById(sessionId: string, reason: string): Promise<void> {
    const s = await this.prisma.user_sessions.findUnique({ where: { id: sessionId } });
    if (s) await this.revokeUserFamily(s.family_id, reason);
  }

  verifyUserAccess(token: string): UserAccessClaims {
    const claims = this.jwt.verify<UserAccessClaims>(token, { secret: this.env.JWT_ACCESS_SECRET });
    if (claims.typ !== 'user') throw new Error('wrong token type');
    return claims;
  }

  /* ------------------------------------------------------------ customers (salon-local) */

  async createCustomerSession(tx: Tx, salonId: string, customerId: string, meta: RequestMeta, familyId: string = randomUUID()): Promise<TokenPair & { session_id: string }> {
    const refresh = randomToken();
    const session = await tx.customer_sessions.create({
      data: {
        salon_id: salonId,
        customer_id: customerId,
        family_id: familyId,
        refresh_token_hash: this.hashRefresh(refresh),
        user_agent: meta.userAgent?.slice(0, 300) ?? null,
        ip_address: meta.ip?.replace(/^::ffff:/, '') ?? null,
        expires_at: this.refreshExpiry(),
      },
    });
    const claims: CustomerAccessClaims = { sub: customerId, sid: session.id, salon: salonId, typ: 'customer' };
    return {
      access_token: this.jwt.sign(claims, { secret: this.env.JWT_CUSTOMER_ACCESS_SECRET, expiresIn: this.env.JWT_ACCESS_TTL_SECONDS }),
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: this.env.JWT_ACCESS_TTL_SECONDS,
      session_id: session.id,
    };
  }

  /**
   * Customer refresh tokens are salon-bound; the client sends the salon id it
   * holds the token for, and the lookup happens inside that salon's RLS context.
   */
  async rotateCustomerSession(salonId: string, refreshToken: string, meta: RequestMeta): Promise<TokenPair> {
    const hash = this.hashRefresh(refreshToken);
    const outcome = await this.db.run({ salonId }, async (tx) => {
      const session = await tx.customer_sessions.findUnique({ where: { refresh_token_hash: hash } });
      if (!session) return { error: 'invalid' as const };
      if (session.revoked_at || session.rotated_at) {
        await tx.customer_sessions.updateMany({
          where: { family_id: session.family_id, revoked_at: null },
          data: { revoked_at: new Date(), revoked_reason: 'refresh_token_reuse' },
        });
        return { error: 'reused' as const };
      }
      if (session.expires_at <= new Date()) return { error: 'expired' as const };
      const claimed = await tx.customer_sessions.updateMany({
        where: { id: session.id, rotated_at: null, revoked_at: null },
        data: { rotated_at: new Date(), last_used_at: new Date() },
      });
      if (claimed.count !== 1) return { error: 'reused' as const };
      const next = await this.createCustomerSession(tx, salonId, session.customer_id, meta, session.family_id);
      await tx.customer_sessions.update({ where: { id: session.id }, data: { replaced_by_id: next.session_id } });
      const { session_id: _sid, ...pair } = next;
      return { pair };
    });
    if ('pair' in outcome && outcome.pair) return outcome.pair;
    if (outcome.error === 'reused') {
      throw AppError.unauthenticated('Refresh token was already used; sessions revoked', ERROR_CODES.TOKEN_REUSED);
    }
    throw AppError.unauthenticated(outcome.error === 'expired' ? 'Refresh token expired' : 'Invalid refresh token');
  }

  verifyCustomerAccess(token: string): CustomerAccessClaims {
    const claims = this.jwt.verify<CustomerAccessClaims>(token, { secret: this.env.JWT_CUSTOMER_ACCESS_SECRET });
    if (claims.typ !== 'customer') throw new Error('wrong token type');
    return claims;
  }
}
