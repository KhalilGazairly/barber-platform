import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { CreateReviewInput, ReviewListQuery } from '@barber/validation';
import { CustomerContext, RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { Paginated } from '../../common/http/response.interceptor';
import { TenantDb } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';

/** One review per completed appointment, by the customer who had it. */
@Injectable()
export class ReviewsService {
  constructor(private readonly db: TenantDb, private readonly audit: AuditService) {}

  create(ctx: CustomerContext, appointmentId: string, input: CreateReviewInput) {
    return this.db.run(ctx.db, async (tx) => {
      const a = await tx.appointments.findFirst({ where: { id: appointmentId, salon_id: ctx.salonId, customer_id: ctx.customerId } });
      if (!a) throw AppError.notFound('Appointment');
      if (a.status !== 'completed') throw AppError.unprocessable(ERROR_CODES.INVALID_STATUS_TRANSITION, 'Only completed appointments can be reviewed');
      const existing = await tx.reviews.findFirst({ where: { appointment_id: a.id } });
      if (existing) throw AppError.conflict(ERROR_CODES.CONFLICT, 'This appointment has already been reviewed');
      return tx.reviews.create({
        data: {
          salon_id: ctx.salonId, branch_id: a.branch_id, customer_id: ctx.customerId, appointment_id: a.id, staff_id: a.staff_id,
          rating: input.rating, comment: input.comment ?? null,
        },
      });
    });
  }

  list(ctx: TenantContext, q: ReviewListQuery) {
    return this.db.run(ctx.db, async (tx) => {
      const where: Prisma.reviewsWhereInput = {
        salon_id: ctx.salonId,
        ...(ctx.branchId ? { branch_id: ctx.branchId } : q.branch_id ? { branch_id: q.branch_id } : {}),
        ...(q.staff_id ? { staff_id: q.staff_id } : {}),
        ...(q.rating ? { rating: q.rating } : {}),
      };
      const [rows, total, agg] = await Promise.all([
        tx.reviews.findMany({
          where, orderBy: { created_at: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size,
          include: { customers: { select: { id: true, full_name: true } }, staff: { select: { id: true, display_name: true } } },
        }),
        tx.reviews.count({ where }),
        tx.reviews.aggregate({ where, _avg: { rating: true } }),
      ]);
      return Paginated.of(rows, total, q.page, q.page_size).withSummary({ average_rating: agg._avg.rating ? Number(agg._avg.rating.toFixed(2)) : null });
    });
  }

  reply(ctx: TenantContext, id: string, reply: string, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const r = await tx.reviews.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!r) throw AppError.notFound('Review');
      const updated = await tx.reviews.update({ where: { id }, data: { reply, replied_at: new Date(), replied_by_user_id: ctx.userId } });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'review.reply', entityType: 'review', entityId: id, before: r, after: updated, meta });
      return updated;
    });
  }

  setPublished(ctx: TenantContext, id: string, isPublished: boolean, meta: RequestMeta) {
    return this.db.run(ctx.db, async (tx) => {
      const r = await tx.reviews.findFirst({ where: { id, salon_id: ctx.salonId } });
      if (!r) throw AppError.notFound('Review');
      const updated = await tx.reviews.update({ where: { id }, data: { is_published: isPublished } });
      await this.audit.log(tx, { salonId: ctx.salonId, actorUserId: ctx.userId, action: 'review.publish', entityType: 'review', entityId: id, before: r, after: updated, meta });
      return updated;
    });
  }

  /** Published reviews for the public salon profile (no customer phone numbers). */
  async publicList(salonId: string) {
    const open = await this.db.global.$queryRaw<{ ok: boolean }[]>`SELECT public_salon_is_open(${salonId}::uuid) AS ok`;
    if (!open[0]?.ok) throw AppError.notFound('Salon');
    return this.db.run({ salonId }, async (tx) => {
      const [rows, agg] = await Promise.all([
        tx.reviews.findMany({
          where: { salon_id: salonId, is_published: true }, orderBy: { created_at: 'desc' }, take: 50,
          select: {
            id: true, rating: true, comment: true, reply: true, created_at: true,
            staff: { select: { id: true, display_name: true } }, customers: { select: { full_name: true } },
          },
        }),
        tx.reviews.aggregate({ where: { salon_id: salonId, is_published: true }, _avg: { rating: true }, _count: { _all: true } }),
      ]);
      return {
        average_rating: agg._avg.rating ? Number(agg._avg.rating.toFixed(2)) : null, count: agg._count._all,
        reviews: rows.map(({ customers, ...r }) => ({ ...r, customer_name: customers.full_name.split(' ')[0] })),
      };
    });
  }
}
