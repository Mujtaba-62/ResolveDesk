import { HttpException, HttpStatus } from '@nestjs/common';

export class AppError extends HttpException {
  constructor(status: number, public readonly code: string, message: string, details?: unknown) {
    super({ statusCode: status, code, message, details }, status);
  }
}
export const staleVersion = () => new AppError(HttpStatus.CONFLICT, 'STALE_VERSION', 'Ticket changed; reload and retry');
export const notFound = (what = 'Resource') => new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', `${what} not found`);
export const forbidden = (msg = 'You do not have permission to perform this action') => new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN', msg);
export const badRequest = (code: string, msg: string) => new AppError(HttpStatus.BAD_REQUEST, code, msg);
export const conflict = (code: string, msg: string) => new AppError(HttpStatus.CONFLICT, code, msg);
