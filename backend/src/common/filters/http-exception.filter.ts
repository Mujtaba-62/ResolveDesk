import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Response } from 'express';
import { QueryFailedError } from 'typeorm';
import { loadConfig } from '../../config/configuration';
import { htmlPage, wantsHtml } from '../http/html-page';
import { AppRequest } from '../request-context';

const CODE_BY_STATUS: Record<number, string> = {
  400: 'VALIDATION_FAILED', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE', 429: 'RATE_LIMITED',
};

/** Uniform error envelope: {statusCode, code, message, requestId}. Never leaks stack traces. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<AppRequest>();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message: string | string[] = 'Unexpected error';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse() as any;
      code = (typeof body === 'object' && body.code) || CODE_BY_STATUS[status] || 'ERROR';
      message = typeof body === 'string' ? body : body.message ?? exception.message;
      details = typeof body === 'object' ? body.details : undefined;
      if (status === 413 || (exception as any).name === 'PayloadTooLargeException') code = 'PAYLOAD_TOO_LARGE';
    } else if (exception instanceof QueryFailedError) {
      const pg = (exception as any).driverError ?? {};
      if (pg.code === '23505') { status = 409; code = 'DUPLICATE'; message = 'A record with these values already exists'; }
      else if (pg.code === '23503') { status = 400; code = 'INVALID_REFERENCE'; message = 'Referenced record does not exist in this organization'; }
      else if (pg.code === '23514' || pg.code === '22P02') { status = 400; code = 'CONSTRAINT_VIOLATION'; message = 'Value violates a data constraint'; }
      else this.logger.error(`DB error rid=${req.correlationId}: ${pg.code} ${pg.message}`);
    } else if (isBodyParserError(exception)) {
      // body-parser errors (too large / malformed JSON) are plain Errors carrying a status.
      const e = exception as { type?: string; status?: number };
      if (e.type === 'entity.too.large' || e.status === 413) { status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Request body is too large'; }
      else { status = 400; code = 'MALFORMED_BODY'; message = 'Request body could not be parsed'; }
    } else {
      this.logger.error(`Unhandled error rid=${req.correlationId}`, (exception as Error)?.stack);
    }
    if (status >= 500) message = 'Unexpected error'; // never echo internal messages
    if (wantsHtml(req)) {
      // Someone opened an API URL in the browser: show a friendly page instead of raw JSON.
      const friendly: Record<number, [string, string]> = {
        401: ['Sign in required', 'This address is part of the ResolveDesk API. Please use the app to sign in.'],
        403: ['Not allowed', 'You do not have permission to view this.'],
        404: ['Page not found', 'This address is part of the ResolveDesk API and has no page to show. Open the app instead.'],
      };
      const [title, msg] = friendly[status] ?? (status >= 500 ? ['Something went wrong', 'Please try again in a moment.'] : ['Request not completed', 'Please use the ResolveDesk app.']);
      res.status(status).type('html').send(htmlPage({ title, message: msg, appUrl: loadConfig().appUrl, status, requestId: req.correlationId }));
      return;
    }
    res.status(status).json({ statusCode: status, code, message, ...(details ? { details } : {}), requestId: req.correlationId });
  }
}

function isBodyParserError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const x = e as { type?: unknown; status?: unknown; statusCode?: unknown };
  const st = typeof x.status === 'number' ? x.status : typeof x.statusCode === 'number' ? x.statusCode : 0;
  return (typeof x.type === 'string' && x.type.startsWith('entity.')) || st === 413 || st === 400;
}
