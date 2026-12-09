import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { PaginationMeta } from '@barber/shared-types';

/** Marker for paginated results so the envelope carries `meta`. */
export class Paginated<T> {
  constructor(public readonly items: T[], public readonly meta: PaginationMeta) {}
  /** Adds aggregate figures (e.g. totals per payment method) to `meta.summary`. */
  withSummary(summary: Record<string, unknown>): Paginated<T> {
    return new Paginated(this.items, { ...this.meta, summary });
  }
  static of<T>(items: T[], total: number, page: number, pageSize: number): Paginated<T> {
    return new Paginated(items, { page, page_size: pageSize, total, total_pages: Math.max(1, Math.ceil(total / pageSize)) });
  }
}

/** Wraps every successful response as { data, meta? }. */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      map((value) => {
        if (value instanceof Paginated) return { data: value.items, meta: value.meta };
        return { data: value ?? null };
      }),
    );
  }
}
