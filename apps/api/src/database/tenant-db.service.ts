import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { mapDbError } from '../common/errors/db-errors';
import { PrismaService } from './prisma.service';

export type Tx = Prisma.TransactionClient;

/** Database session context, applied transaction-locally (SET LOCAL semantics). */
export interface DbContext {
  salonId?: string | null;
  userId?: string | null;
  customerId?: string | null;
  platformAdmin?: boolean;
}

export interface RunOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  timeoutMs?: number;
}

/**
 * Every database access in the API goes through run(): it opens a transaction,
 * sets app.salon_id / app.user_id / app.customer_id / app.platform_admin with
 * set_config(..., is_local => true) and runs the callback. RLS policies read
 * these settings, so a query can never see another salon's rows even if a
 * WHERE clause is forgotten. Settings vanish at COMMIT/ROLLBACK, so pooled
 * connections never leak context.
 */
@Injectable()
export class TenantDb {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(ctx: DbContext, fn: (tx: Tx) => Promise<T>, opts: RunOptions = {}): Promise<T> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT
            set_config('app.salon_id', ${ctx.salonId ?? ''}, true),
            set_config('app.user_id', ${ctx.userId ?? ''}, true),
            set_config('app.customer_id', ${ctx.customerId ?? ''}, true),
            set_config('app.platform_admin', ${ctx.platformAdmin ? 'on' : ''}, true)`;
          return fn(tx);
        },
        { maxWait: 5_000, timeout: opts.timeoutMs ?? 15_000, isolationLevel: opts.isolationLevel },
      );
    } catch (err) {
      throw mapDbError(err);
    }
  }

  /** Global (non-tenant) tables only: users, sessions, OTP, plans, roles. */
  get global(): PrismaService {
    return this.prisma;
  }
}

/** Serialises concurrent work on the same key inside the current transaction. */
export async function advisoryXactLock(tx: Tx, namespace: string, key: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${key}))::text`;
}
