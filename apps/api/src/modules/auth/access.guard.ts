import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionCode } from '@barber/shared-types';
import { AppRequest } from '../../common/auth-context';
import {
  META_ACTIVE_SUBSCRIPTION, META_CUSTOMER, META_NO_TENANT, META_PERMISSIONS_ALL,
  META_PERMISSIONS_ANY, META_PLATFORM_ADMIN, META_PUBLIC,
} from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../database/prisma.service';
import { TenantDb } from '../../database/tenant-db.service';
import { TenantResolver } from './tenant-resolver.service';
import { TokenService } from './token.service';

function bearer(req: AppRequest): string | undefined {
  const h = req.headers['authorization'];
  const v = Array.isArray(h) ? h[0] : h;
  if (!v?.startsWith('Bearer ')) return undefined;
  return v.slice(7).trim() || undefined;
}

/**
 * Single global guard implementing, in order:
 *  1. authentication (user or customer token, session not revoked)
 *  2. platform admin checks
 *  3. tenant resolution from X-Salon-Id (membership verified)
 *  4. permission checks
 *  5. subscription checks for write paths
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
    private readonly tenants: TenantResolver,
  ) {}

  private meta<T>(key: string, ctx: ExecutionContext): T | undefined {
    return this.reflector.getAllAndOverride<T>(key, [ctx.getHandler(), ctx.getClass()]);
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (this.meta<boolean>(META_PUBLIC, ctx)) return true;

    const token = bearer(req);
    if (!token) throw AppError.unauthenticated();

    /* ---------------- customer routes ---------------- */
    if (this.meta<boolean>(META_CUSTOMER, ctx)) {
      let claims;
      try { claims = this.tokens.verifyCustomerAccess(token); } catch { throw AppError.unauthenticated('Invalid or expired token'); }
      const ok = await this.db.run({ salonId: claims.salon, customerId: claims.sub }, async (tx) => {
        const s = await tx.customer_sessions.findFirst({ where: { id: claims.sid, revoked_at: null }, select: { id: true } });
        const c = await tx.customers.findFirst({ where: { id: claims.sub, deleted_at: null, status: 'active' }, select: { id: true } });
        const open = await tx.$queryRaw<{ ok: boolean }[]>`SELECT public_salon_is_open(${claims.salon}::uuid) AS ok`;
        return !!s && !!c && open[0]?.ok === true;
      });
      if (!ok) throw AppError.unauthenticated('Session is no longer valid');
      req.principal = { kind: 'customer', customerId: claims.sub, salonId: claims.salon, sessionId: claims.sid };
      req.customer = { salonId: claims.salon, customerId: claims.sub, db: { salonId: claims.salon, customerId: claims.sub } };
      return true;
    }

    /* ---------------- business user routes ---------------- */
    let claims;
    try { claims = this.tokens.verifyUserAccess(token); } catch { throw AppError.unauthenticated('Invalid or expired token'); }
    const session = await this.prisma.user_sessions.findUnique({
      where: { id: claims.sid },
      select: { revoked_at: true, user_id: true, users: { select: { status: true, platform_role_id: true } } },
    });
    if (!session || session.revoked_at || session.user_id !== claims.sub || session.users.status !== 'active') {
      throw AppError.unauthenticated('Session is no longer valid');
    }
    let platformPermissions = new Set<string>();
    if (session.users.platform_role_id) {
      const perms = await this.prisma.role_permissions.findMany({
        where: { role_id: session.users.platform_role_id },
        select: { permissions: { select: { code: true } } },
      });
      platformPermissions = new Set(perms.map((p) => p.permissions.code));
    }
    req.principal = {
      kind: 'user',
      userId: claims.sub,
      sessionId: claims.sid,
      isPlatformAdmin: !!session.users.platform_role_id,
      platformPermissions,
    };

    const platformPerms = this.meta<PermissionCode[]>(META_PLATFORM_ADMIN, ctx);
    if (platformPerms) {
      if (!req.principal.isPlatformAdmin) throw AppError.forbidden('Platform administrator access required');
      if (!platformPerms.every((p) => platformPermissions.has(p))) throw AppError.forbidden();
      return true;
    }
    if (this.meta<boolean>(META_NO_TENANT, ctx)) return true;

    const header = req.headers['x-salon-id'];
    const tenant = await this.tenants.resolve(claims.sub, Array.isArray(header) ? header[0] : header);
    req.tenant = tenant;

    const all = this.meta<PermissionCode[]>(META_PERMISSIONS_ALL, ctx) ?? [];
    const any = this.meta<PermissionCode[]>(META_PERMISSIONS_ANY, ctx) ?? [];
    if (!all.every((p) => tenant.permissions.has(p))) throw AppError.forbidden();
    if (any.length && !any.some((p) => tenant.permissions.has(p))) throw AppError.forbidden();

    if (this.meta<boolean>(META_ACTIVE_SUBSCRIPTION, ctx)) {
      await this.tenants.assertOperationalSubscription(tenant);
    }
    return true;
  }
}
