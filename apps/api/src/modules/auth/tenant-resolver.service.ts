import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES, OPERATIONAL_SUBSCRIPTION_STATUSES, PermissionCode, SalonRoleCode, SubscriptionStatus } from '@barber/shared-types';
import { AppError } from '../../common/errors/app-error';
import { TenantContext } from '../../common/auth-context';
import { TenantDb } from '../../database/tenant-db.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Turns an untrusted X-Salon-Id header into a verified TenantContext (BR-T-3).
 * Step 1 runs with only app.user_id set: RLS exposes nothing but the caller's
 * own memberships. Only after an active membership is found is a context with
 * app.salon_id ever created.
 */
@Injectable()
export class TenantResolver {
  constructor(private readonly db: TenantDb) {}

  async resolve(userId: string, salonIdHeader: string | undefined): Promise<TenantContext> {
    if (!salonIdHeader || !UUID_RE.test(salonIdHeader)) {
      throw new AppError(HttpStatus.BAD_REQUEST, ERROR_CODES.SALON_CONTEXT_REQUIRED, 'X-Salon-Id header with a valid salon id is required');
    }
    const salonId = salonIdHeader.toLowerCase();

    const membership = await this.db.run({ userId }, async (tx) => {
      const m = await tx.user_salon_roles.findFirst({
        where: { user_id: userId, salon_id: salonId, is_active: true },
        include: { roles: { include: { role_permissions: { include: { permissions: true } } } }, salons: true },
      });
      return m;
    });
    // Same response for "no such salon" and "not a member": no tenant enumeration.
    if (!membership) throw AppError.forbidden('You are not a member of this salon');
    if (membership.salons.status !== 'active') {
      throw new AppError(HttpStatus.FORBIDDEN, ERROR_CODES.SALON_INACTIVE, `Salon is ${membership.salons.status}`);
    }

    const staff = await this.db.run({ salonId, userId }, (tx) =>
      tx.staff.findFirst({ where: { salon_id: salonId, user_id: userId, status: { not: 'terminated' } }, select: { id: true } }),
    );

    const permissions = new Set(membership.roles.role_permissions.map((rp) => rp.permissions.code));
    return {
      salonId,
      userId,
      role: membership.roles.code as SalonRoleCode,
      permissions,
      branchId: membership.branch_id,
      staffId: staff?.id ?? null,
      db: { salonId, userId },
      has: (p: PermissionCode) => permissions.has(p),
    };
  }

  async assertOperationalSubscription(ctx: TenantContext): Promise<void> {
    const sub = await this.db.run(ctx.db, (tx) =>
      tx.salon_subscriptions.findFirst({
        where: { salon_id: ctx.salonId, status: { in: ['trial', 'active', 'past_due'] } },
        select: { status: true, trial_ends_at: true },
      }),
    );
    const ok =
      sub &&
      OPERATIONAL_SUBSCRIPTION_STATUSES.includes(sub.status as SubscriptionStatus) &&
      !(sub.status === 'trial' && sub.trial_ends_at && sub.trial_ends_at <= new Date());
    if (!ok) {
      throw new AppError(HttpStatus.PAYMENT_REQUIRED, ERROR_CODES.SUBSCRIPTION_INACTIVE, 'The salon subscription is not active. Renew the subscription to continue.');
    }
  }
}
