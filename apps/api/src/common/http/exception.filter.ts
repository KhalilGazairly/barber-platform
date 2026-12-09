import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ERROR_CODES } from '@barber/shared-types';
import { Request, Response } from 'express';
import { AppError } from '../errors/app-error';
import { mapDbError } from '../errors/db-errors';

/** Formats every error as { error: { code, message, details, request_id } }. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    const mapped = mapDbError(exception);

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: string = 'INTERNAL_ERROR';
    let message = 'Unexpected error';
    let details: unknown;

    if (mapped instanceof AppError) {
      status = mapped.status;
      code = mapped.code;
      message = mapped.message;
      details = mapped.details;
    } else if (mapped instanceof ThrottlerException) {
      status = HttpStatus.TOO_MANY_REQUESTS;
      code = ERROR_CODES.RATE_LIMITED;
      message = 'Too many requests, please slow down';
    } else if (mapped instanceof HttpException) {
      status = mapped.getStatus();
      const body = mapped.getResponse() as string | { message?: string | string[] };
      message = typeof body === 'string' ? body : Array.isArray(body.message) ? body.message.join(', ') : body.message ?? mapped.message;
      code =
        status === 404 ? ERROR_CODES.NOT_FOUND
        : status === 401 ? ERROR_CODES.UNAUTHENTICATED
        : status === 403 ? ERROR_CODES.FORBIDDEN
        : status === 400 ? ERROR_CODES.VALIDATION_FAILED
        : status === 413 ? ERROR_CODES.FILE_TOO_LARGE
        : 'HTTP_ERROR';
    }

    if (status >= 500) {
      this.logger.error(`${req.method} ${req.url} [${req.id}]`, (exception as Error)?.stack ?? String(exception));
    }
    res.status(status).json({ error: { code, message, details, request_id: req.id } });
  }
}
