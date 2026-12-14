import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import type { RequestContext } from '../types';

/**
 * Asigna un identificador de petición, lo devuelve en `x-request-id`
 * y registra método, ruta, estado y duración.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & RequestContext>();
    const response = http.getResponse<Response>();

    const requestId = request.requestId ?? randomUUID();
    request.requestId = requestId;
    response.setHeader('x-request-id', requestId);

    const startedAt = Date.now();
    const { method } = request;
    const url = request.originalUrl ?? request.url;

    return next.handle().pipe(
      tap({
        next: () => {
          const duration = Date.now() - startedAt;
          this.logger.log(`${method} ${url} ${response.statusCode} ${duration}ms [${requestId}]`);
        },
        error: () => {
          const duration = Date.now() - startedAt;
          this.logger.warn(`${method} ${url} ERROR ${duration}ms [${requestId}]`);
        },
      }),
    );
  }
}
