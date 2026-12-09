import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RequestMeta } from '../../common/auth-context';
import { Tx } from '../../database/tenant-db.service';

export interface AuditEntry {
  salonId: string;
  actorUserId?: string | null;
  actorCustomerId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  meta?: RequestMeta;
}

const toJson = (v: unknown): Prisma.InputJsonValue | undefined =>
  v === undefined || v === null ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);

/** Writes audit rows in the SAME transaction as the change they describe. */
@Injectable()
export class AuditService {
  async log(tx: Tx, e: AuditEntry): Promise<void> {
    await tx.audit_logs.create({
      data: {
        salon_id: e.salonId,
        actor_type: e.actorUserId ? 'user' : e.actorCustomerId ? 'customer' : 'system',
        actor_user_id: e.actorUserId ?? null,
        actor_customer_id: e.actorCustomerId ?? null,
        action: e.action,
        entity_type: e.entityType,
        entity_id: e.entityId ?? null,
        before_data: toJson(e.before),
        after_data: toJson(e.after),
        ip_address: e.meta?.ip ? e.meta.ip.replace(/^::ffff:/, '') : null,
        user_agent: e.meta?.userAgent?.slice(0, 300) ?? null,
        request_id: e.meta?.requestId ?? null,
      },
    });
  }

  async platform(
    tx: Tx,
    e: { actorUserId: string; action: string; targetSalonId?: string | null; entityType: string; entityId?: string | null; details?: unknown; ip?: string },
  ): Promise<void> {
    await tx.platform_audit_logs.create({
      data: {
        actor_user_id: e.actorUserId,
        action: e.action,
        target_salon_id: e.targetSalonId ?? null,
        entity_type: e.entityType,
        entity_id: e.entityId ?? null,
        details: toJson(e.details) ?? {},
        ip_address: e.ip ? e.ip.replace(/^::ffff:/, '') : null,
      },
    });
  }
}
