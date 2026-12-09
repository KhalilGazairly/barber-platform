import { Injectable } from '@nestjs/common';
import { InviteMemberInput, UpdateSalonInput, UpdateSalonSettingsInput } from '@barber/validation';
import { ERROR_CODES } from '@barber/shared-types';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { randomToken } from '../../common/utils/crypto';
import { TenantDb } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';

@Injectable()
export class SalonsService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService, private readonly passwords: PasswordService) {}

  current(ctx: TenantContext) {
    return this.db.run(ctx.db, async (tx) => {
      const salon = await tx.salons.findUnique({ where: { id: ctx.salonId } });
      if (!salon) throw AppError.notFound('Salon');
      return { ...salon, my_role: ctx.role, my_permissions: [...ctx.permissions].sort(), my_staff_id: ctx.staffId, my_branch_id: ctx.branchId };
    });
  }

  update(ctx: TenantContext, input: UpdateSalonInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const before = await tx.salons.findUniqueOrThrow({ where: { id: ctx.salonId } });
      const { phone, ...rest } = input;
      const updated = await tx.salons.update({
        where: { id: ctx.salonId },
        data: { ...rest, ...(phone !== undefined ? { phone_normalized: phone } : {}) },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'salon.updated', entityType: 'salon', entityId: ctx.salonId, before, after: updated, meta });
      return updated;
    });
  }

  settings(ctx: TenantContext) {
    return this.db.run(ctx.db, (tx) => tx.salon_settings.findUniqueOrThrow({ where: { salon_id: ctx.salonId } }));
  }

  updateSettings(ctx: TenantContext, input: UpdateSalonSettingsInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const before = await tx.salon_settings.findUniqueOrThrow({ where: { salon_id: ctx.salonId } });
      const updated = await tx.salon_settings.update({ where: { salon_id: ctx.salonId }, data: input });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'settings.updated', entityType: 'salon_settings', entityId: before.id, before, after: updated, meta });
      return updated;
    });
  }

  members(ctx: TenantContext) {
    return this.db.run(ctx.db, async (tx) => {
      const rows = await tx.user_salon_roles.findMany({
        where: { salon_id: ctx.salonId },
        include: { roles: true, users_user_salon_roles_user_idTousers: { select: { id: true, full_name: true, phone_normalized: true } } },
        orderBy: { created_at: 'asc' },
      });
      return rows.map((r) => ({
        id: r.id, user_id: r.user_id, role: r.roles.code, branch_id: r.branch_id, is_active: r.is_active,
        full_name: r.users_user_salon_roles_user_idTousers.full_name, phone: r.users_user_salon_roles_user_idTousers.phone_normalized,
        created_at: r.created_at,
      }));
    });
  }

  /**
   * Adds a member. If the phone has no account, one is created with a temporary
   * password (returned once) that the member should change via reset-password.
   */
  async invite(ctx: TenantContext, input: InviteMemberInput, meta: RequestMeta) {
    let user = await this.db.global.users.findUnique({ where: { phone_normalized: input.phone } });
    let temporaryPassword: string | undefined;
    if (!user) {
      temporaryPassword = input.temporary_password ?? randomToken(9);
      user = await this.db.global.users.create({
        data: { full_name: input.full_name, phone_normalized: input.phone, password_hash: await this.passwords.hash(temporaryPassword) },
      });
    }
    const userId = user.id;
    const member = await this.db.run(ctx.db, async (tx) => {
      const role = await tx.roles.findUniqueOrThrow({ where: { code: input.role } });
      const existing = await tx.user_salon_roles.findFirst({ where: { salon_id: ctx.salonId, user_id: userId } });
      if (existing?.is_active) throw AppError.conflict(ERROR_CODES.CONFLICT, 'User is already a member of this salon');
      const row = existing
        ? await tx.user_salon_roles.update({ where: { id: existing.id }, data: { role_id: role.id, branch_id: input.branch_id ?? null, is_active: true } })
        : await tx.user_salon_roles.create({
            data: { salon_id: ctx.salonId, user_id: userId, role_id: role.id, branch_id: input.branch_id ?? null, invited_by_user_id: ctx.userId },
          });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'member.added', entityType: 'user_salon_role', entityId: row.id, after: { user_id: userId, role: input.role }, meta });
      return row;
    });
    return { ...member, role: input.role, temporary_password: temporaryPassword };
  }

  async updateMember(ctx: TenantContext, memberId: string, input: { role?: 'MANAGER' | 'RECEPTIONIST' | 'BARBER'; is_active?: boolean; branch_id?: string | null }, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const m = await tx.user_salon_roles.findFirst({ where: { id: memberId, salon_id: ctx.salonId }, include: { roles: true } });
      if (!m) throw AppError.notFound('Member');
      if (m.roles.code === 'OWNER') throw AppError.forbidden('The owner membership cannot be changed');
      const role = input.role ? await tx.roles.findUniqueOrThrow({ where: { code: input.role } }) : undefined;
      const updated = await tx.user_salon_roles.update({
        where: { id: m.id },
        data: { role_id: role?.id, is_active: input.is_active, branch_id: input.branch_id },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'member.updated', entityType: 'user_salon_role', entityId: m.id, before: m, after: updated, meta });
      return updated;
    });
  }
}
