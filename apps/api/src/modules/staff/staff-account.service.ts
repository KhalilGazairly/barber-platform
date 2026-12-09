import { Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@barber/shared-types';
import { StaffAccountInput } from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { TenantDb, advisoryXactLock } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { SalonsService } from '../salons/salons.service';
import { deactivateBarberMembership } from './staff.service';

/**
 * A barber's login. Linking sets staff.user_id, which is how the API knows whose
 * appointments, queue tickets and commissions are "own" for a BARBER member.
 */
@Injectable()
export class StaffAccountService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService, private readonly salons: SalonsService) {}

  private scope(ctx: TenantContext) {
    return { salon_id: ctx.salonId, ...(ctx.branchId ? { branch_id: ctx.branchId } : {}) };
  }

  /**
   * Phone of an active member (e.g. an owner who also cuts hair): link only, their role is kept.
   * Otherwise the phone is added as a BARBER limited to the barber's branch; a new user gets a
   * temporary password that is returned once.
   */
  async link(ctx: TenantContext, staffId: string, input: StaffAccountInput, meta: RequestMeta) {
    const staff = await this.db.run(ctx.db, (tx) => tx.staff.findFirst({ where: { id: staffId, ...this.scope(ctx) } }));
    if (!staff) throw AppError.notFound('Staff member');
    if (staff.status === 'terminated') throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'Terminated staff cannot get an account');
    if (staff.user_id) throw AppError.conflict(ERROR_CODES.CONFLICT, 'This barber already has an account');

    const user = await this.db.global.users.findUnique({ where: { phone_normalized: input.phone }, select: { id: true } });
    const member = user
      ? await this.db.run(ctx.db, (tx) => tx.user_salon_roles.findFirst({ where: { salon_id: ctx.salonId, user_id: user.id, is_active: true }, include: { roles: true } }))
      : null;
    if (user) {
      const other = await this.db.run(ctx.db, (tx) => tx.staff.findFirst({ where: { salon_id: ctx.salonId, user_id: user.id }, select: { id: true } }));
      if (other) throw AppError.conflict(ERROR_CODES.CONFLICT, 'This phone is already linked to another barber');
    }

    let userId = user?.id;
    let temporaryPassword: string | undefined;
    let role = member?.roles.code;
    if (!member) {
      const invited = await this.salons.invite(ctx, {
        phone: input.phone, full_name: staff.display_name, role: 'BARBER', branch_id: staff.branch_id, temporary_password: input.temporary_password,
      }, meta);
      userId = invited.user_id;
      temporaryPassword = invited.temporary_password;
      role = 'BARBER';
    }

    await this.db.run(ctx.db, async (tx) => {
      await advisoryXactLock(tx, 'staff', staffId);
      const fresh = await tx.staff.findFirstOrThrow({ where: { id: staffId, salon_id: ctx.salonId } });
      if (fresh.user_id) throw AppError.conflict(ERROR_CODES.CONFLICT, 'This barber already has an account');
      await tx.staff.update({ where: { id: staffId }, data: { user_id: userId!, phone_normalized: fresh.phone_normalized ?? input.phone } });
      await this.audit.log(tx, {
        salonId: ctx.salonId, actorUserId: ctx.userId, action: 'staff.account_linked', entityType: 'staff', entityId: staffId,
        after: { user_id: userId, role, new_user: !user }, meta,
      });
    });
    return { user_id: userId!, role: role!, phone: input.phone, temporary_password: temporaryPassword };
  }

  /** Removes the link; a plain BARBER membership is deactivated too (history and earnings stay). */
  async unlink(ctx: TenantContext, staffId: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      await advisoryXactLock(tx, 'staff', staffId);
      const staff = await tx.staff.findFirst({ where: { id: staffId, ...this.scope(ctx) } });
      if (!staff) throw AppError.notFound('Staff member');
      if (!staff.user_id) throw AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'This barber has no account');
      if (staff.user_id === ctx.userId) throw AppError.forbidden('You cannot remove your own account link');
      await tx.staff.update({ where: { id: staffId }, data: { user_id: null } });
      const deactivated = await deactivateBarberMembership(tx, ctx.salonId, staff.user_id);
      await this.audit.log(tx, {
        salonId: ctx.salonId, actorUserId: ctx.userId, action: 'staff.account_unlinked', entityType: 'staff', entityId: staffId,
        before: { user_id: staff.user_id }, after: { membership_deactivated: deactivated }, meta,
      });
      return { unlinked: true, membership_deactivated: deactivated };
    });
  }

  /** The linked account, for the barber screen. */
  account(ctx: TenantContext, staffId: string) {
    return this.db.run(ctx.db, async (tx) => {
      const staff = await tx.staff.findFirst({ where: { id: staffId, ...this.scope(ctx) }, select: { user_id: true } });
      if (!staff) throw AppError.notFound('Staff member');
      if (!staff.user_id) return null;
      const m = await tx.user_salon_roles.findFirst({
        where: { salon_id: ctx.salonId, user_id: staff.user_id }, include: { roles: true, users_user_salon_roles_user_idTousers: { select: { phone_normalized: true, last_login_at: true } } },
      });
      return {
        user_id: staff.user_id, member_id: m?.id ?? null, role: m?.roles.code ?? null, is_active: m?.is_active ?? false,
        phone: m?.users_user_salon_roles_user_idTousers.phone_normalized ?? null, last_login_at: m?.users_user_salon_roles_user_idTousers.last_login_at ?? null,
      };
    });
  }
}
