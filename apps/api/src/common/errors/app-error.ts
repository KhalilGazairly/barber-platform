import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES, ErrorCode } from '@barber/shared-types';

/** Domain error with a stable machine-readable code. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode | string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }

  static notFound(entity: string): AppError {
    return new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, `${entity} not found`);
  }
  static forbidden(message = 'You do not have permission to perform this action'): AppError {
    return new AppError(HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN, message);
  }
  static unauthenticated(message = 'Authentication required', code: string = ERROR_CODES.UNAUTHENTICATED): AppError {
    return new AppError(HttpStatus.UNAUTHORIZED, code, message);
  }
  static conflict(code: ErrorCode | string, message: string, details?: unknown): AppError {
    return new AppError(HttpStatus.CONFLICT, code, message, details);
  }
  static unprocessable(code: ErrorCode | string, message: string, details?: unknown): AppError {
    return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);
  }
  static badRequest(message: string, details?: unknown): AppError {
    return new AppError(HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION_FAILED, message, details);
  }
}
