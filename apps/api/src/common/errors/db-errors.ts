import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@barber/shared-types';
import { AppError } from './app-error';

/** Extracts the PostgreSQL SQLSTATE / constraint from a Prisma error, when available. */
export function pgErrorInfo(err: unknown): { code?: string; constraint?: string; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  const meta = (err as { meta?: Record<string, unknown> })?.meta ?? {};
  let code = typeof meta.code === 'string' ? meta.code : undefined;
  if (!code) {
    const m = /(?:Code: `|SqlState\(E?|code: ")([0-9A-Z]{5})/.exec(message);
    if (m) code = m[1];
  }
  if (!code && /exclusion constraint/i.test(message)) code = '23P01';
  if (!code && /violates check constraint/i.test(message)) code = '23514';
  if (!code && /is append-only|can only change while the invoice is draft/.test(message)) code = 'P0001';
  const c = /constraint "([^"]+)"/.exec(message);
  return { code, constraint: c?.[1] ?? (meta.constraint as string | undefined), message };
}

/** Maps database errors to API errors. Unknown errors are re-thrown untouched. */
export function mapDbError(err: unknown): unknown {
  if (err instanceof AppError) return err;
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002':
        return AppError.conflict(ERROR_CODES.CONFLICT, 'A record with the same unique value already exists', {
          target: err.meta?.target,
        });
      case 'P2003':
        return AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'A referenced record does not exist in this salon', {
          field: err.meta?.field_name,
        });
      case 'P2025':
        return AppError.notFound('Record');
      case 'P2034':
        return AppError.conflict(ERROR_CODES.CONFLICT, 'Concurrent update, please retry');
      default:
        break;
    }
  }
  const info = pgErrorInfo(err);
  switch (info.code) {
    case '23P01':
      if (info.constraint === 'appointments_no_overlap' || /appointments_no_overlap/.test(info.message)) {
        return AppError.conflict(ERROR_CODES.SLOT_UNAVAILABLE, 'The barber already has a booking at this time');
      }
      return AppError.conflict(ERROR_CODES.CONFLICT, 'Overlapping period conflicts with an existing record', {
        constraint: info.constraint,
      });
    case '23505':
      return AppError.conflict(ERROR_CODES.CONFLICT, 'A record with the same unique value already exists', {
        constraint: info.constraint,
      });
    case '23503':
      return AppError.unprocessable(ERROR_CODES.NOT_FOUND, 'A referenced record does not exist in this salon');
    case '23514':
      return AppError.unprocessable(ERROR_CODES.VALIDATION_FAILED, 'The operation violates a data integrity rule', {
        constraint: info.constraint,
      });
    case '42501':
      return AppError.forbidden('Operation not permitted');
    case 'P0001':
      return AppError.conflict(ERROR_CODES.CONFLICT, info.message.split('\n').find((l) => /append-only|draft/.test(l))?.trim() ?? 'Operation not permitted on this record');
    default:
      return err;
  }
}
