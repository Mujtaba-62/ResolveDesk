import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { NextFunction, Response } from 'express';
import { AppRequest } from '../request-context';

/** Assigns a correlation id and logs safe request metadata (no bodies, no tokens). */
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');
  use(req: AppRequest, res: Response, next: NextFunction) {
    const incoming = req.header('x-request-id');
    const id = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.correlationId = id;
    res.setHeader('x-request-id', id);
    const start = Date.now();
    res.on('finish', () => {
      if (process.env.NODE_ENV === 'test') return;
      const path = (req.originalUrl || req.url).split('?')[0];
      this.logger.log(`${req.method} ${path} ${res.statusCode} ${Date.now() - start}ms rid=${id}`);
    });
    next();
  }
}
