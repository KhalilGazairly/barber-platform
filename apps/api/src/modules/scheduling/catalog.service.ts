import { Injectable } from '@nestjs/common';
import { Prisma, salon_settings } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { AppError } from '../../common/errors/app-error';
import { Tx } from '../../database/tenant-db.service';
import { Period, ServiceLine } from './engine';

export interface PricedLine extends ServiceLine {
  name_ar: string;
  name_en: string | null;
  price: Prisma.Decimal;
}

/**
 * Resolves effective price/duration/buffer of services for a branch and barber:
 *   price    = branch_services.price ?? services.default_price
 *   duration = staff_services.custom_duration ?? branch_services.duration ?? services.default_duration
 *   buffer   = services.buffer_minutes ?? salon_settings.default_buffer_minutes
 * A service without a branch_services row is available in every branch at its defaults;
 * a row with is_available=false hides it in that branch (BR-C-7).
 */
@Injectable()
export class CatalogService {
  async resolveLines(
    tx: Tx,
    p: { salonId: string; branchId: string; staffId: string | null; serviceIds: string[]; settings: salon_settings; onlineOnly?: boolean },
  ): Promise<PricedLine[]> {
    const unique = [...new Set(p.serviceIds)];
    if (unique.length !== p.serviceIds.length) throw AppError.badRequest('Duplicate services in request');
    const services = await tx.services.findMany({
      where: { salon_id: p.salonId, id: { in: unique }, is_active: true },
      include: { branch_services: { where: { branch_id: p.branchId } } },
    });
    const byId = new Map(services.map((s) => [s.id, s]));
    const staffServices = p.staffId
      ? new Map((await tx.staff_services.findMany({ where: { staff_id: p.staffId, service_id: { in: unique } } })).map((s) => [s.service_id, s]))
      : null;

    return p.serviceIds.map((id) => {
      const s = byId.get(id);
      const bs = s?.branch_services[0];
      if (!s || (bs && !bs.is_available) || (p.onlineOnly && !s.is_bookable_online)) {
        throw AppError.unprocessable(ERROR_CODES.SERVICE_NOT_PROVIDED, 'Service is not available in this branch', { service_id: id });
      }
      const ss = staffServices?.get(id);
      if (staffServices && !ss) {
        throw AppError.unprocessable(ERROR_CODES.SERVICE_NOT_PROVIDED, 'The selected barber does not provide this service', { service_id: id });
      }
      return {
        service_id: id,
        name_ar: s.name_ar,
        name_en: s.name_en,
        price: bs?.price ?? s.default_price,
        duration_minutes: ss?.custom_duration_minutes ?? bs?.duration_minutes ?? s.default_duration_minutes,
        buffer_minutes: s.buffer_minutes ?? p.settings.default_buffer_minutes,
      };
    });
  }

  async branchHours(tx: Tx, branchId: string): Promise<Period[]> {
    return tx.branch_working_hours.findMany({ where: { branch_id: branchId }, select: { day_of_week: true, start_minute: true, end_minute: true } });
  }

  async staffHours(tx: Tx, staffIds: string[]): Promise<Map<string, Period[]>> {
    const rows = await tx.staff_working_hours.findMany({ where: { staff_id: { in: staffIds } } });
    const m = new Map<string, Period[]>(staffIds.map((id) => [id, []]));
    for (const r of rows) m.get(r.staff_id)!.push({ day_of_week: r.day_of_week, start_minute: r.start_minute, end_minute: r.end_minute });
    return m;
  }

  /** Staff ids (active, bookable, in branch) that provide every service. */
  async eligibleStaff(tx: Tx, branchId: string, serviceIds: string[]): Promise<{ id: string; display_name: string }[]> {
    const staff = await tx.staff.findMany({
      where: { branch_id: branchId, status: 'active', is_bookable: true },
      include: { staff_services: { where: { service_id: { in: serviceIds } }, select: { service_id: true } } },
      orderBy: { display_name: 'asc' },
    });
    const need = new Set(serviceIds);
    return staff.filter((s) => new Set(s.staff_services.map((x) => x.service_id)).size === need.size).map((s) => ({ id: s.id, display_name: s.display_name }));
  }
}
