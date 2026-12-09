import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CreateServiceCategoryInput, CreateServiceInput, ServiceListQuery, SetBranchServicesInput, UpdateServiceInput,
} from '@barber/validation';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { TenantDb } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../branches/branches.service';

@Injectable()
export class ServicesService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  listCategories(ctx: TenantContext) {
    return this.db.run(ctx.db, (tx) => tx.service_categories.findMany({ where: { salon_id: ctx.salonId }, orderBy: [{ sort_order: 'asc' }, { name_ar: 'asc' }] }));
  }

  createCategory(ctx: TenantContext, input: CreateServiceCategoryInput) {
    return this.db.run(ctx.db, (tx) => tx.service_categories.create({ data: { ...input, salon_id: ctx.salonId } }));
  }

  /** With branch_id: effective price/duration/availability for that branch. */
  list(ctx: TenantContext, q: ServiceListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const rows = await tx.services.findMany({
        where: { salon_id: ctx.salonId, ...(q.include_inactive === 'true' ? {} : { is_active: true }) },
        include: { branch_services: q.branch_id ? { where: { branch_id: q.branch_id } } : true, service_categories: true },
        orderBy: [{ sort_order: 'asc' }, { name_ar: 'asc' }],
      });
      return rows.map(({ branch_services, service_categories, ...s }) => {
        const bs = q.branch_id ? branch_services[0] : undefined;
        return {
          ...s,
          category: service_categories,
          branch_overrides: q.branch_id ? undefined : branch_services,
          ...(q.branch_id
            ? {
                effective_price: (bs?.price ?? s.default_price).toString(),
                effective_duration_minutes: bs?.duration_minutes ?? s.default_duration_minutes,
                is_available_in_branch: bs ? bs.is_available : true,
              }
            : {}),
        };
      });
    });
  }

  create(ctx: TenantContext, input: CreateServiceInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const s = await tx.services.create({
        data: { ...input, default_price: new Prisma.Decimal(input.default_price), salon_id: ctx.salonId },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'service.created', entityType: 'service', entityId: s.id, after: s, meta });
      return s;
    });
  }

  update(ctx: TenantContext, id: string, input: UpdateServiceInput, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const before = await tx.services.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!before) throw AppError.notFound('Service');
      const s = await tx.services.update({
        where: { id },
        data: { ...input, ...(input.default_price !== undefined ? { default_price: new Prisma.Decimal(input.default_price) } : {}) },
      });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'service.updated', entityType: 'service', entityId: id, before, after: s, meta });
      return s;
    });
  }

  /** PUT semantics: the given list becomes the branch's override set. */
  setBranchServices(ctx: TenantContext, branchId: string, input: SetBranchServicesInput, meta: RequestMeta) {
    assertBranchAccess(ctx, branchId);
    return this.db.run(ctx.db, async (tx) => {
      const branch = await tx.branches.findFirst({ where: { id: branchId, salon_id: ctx.salonId } });
      if (!branch) throw AppError.notFound('Branch');
      await tx.branch_services.deleteMany({ where: { branch_id: branchId } });
      if (input.services.length) {
        await tx.branch_services.createMany({
          data: input.services.map((s) => ({
            salon_id: ctx.salonId, branch_id: branchId, service_id: s.service_id,
            price: s.price == null ? null : new Prisma.Decimal(s.price),
            duration_minutes: s.duration_minutes ?? null, is_available: s.is_available,
          })),
        });
      }
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'branch.services_set', entityType: 'branch', entityId: branchId, after: input, meta });
      return tx.branch_services.findMany({ where: { branch_id: branchId } });
    });
  }
}
