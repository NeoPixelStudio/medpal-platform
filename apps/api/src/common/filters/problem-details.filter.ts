import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import type { RequestContext, TenantContext } from '../types';

interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  requestId?: string;
  tenantId?: string;
  errors?: unknown;
}

const TITLES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'Solicitud no válida',
  [HttpStatus.UNAUTHORIZED]: 'No autenticado',
  [HttpStatus.FORBIDDEN]: 'Acceso denegado',
  [HttpStatus.NOT_FOUND]: 'Recurso no encontrado',
  [HttpStatus.CONFLICT]: 'Conflicto',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'Datos no procesables',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Demasiadas solicitudes',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'Error interno',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'Servicio no disponible',
};

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & RequestContext & { originalUrl?: string }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let detail = 'Se produjo un error inesperado.';
    let title: string | undefined;
    let errors: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        detail = body;
      } else if (body && typeof body === 'object') {
        const payload = body as Record<string, unknown>;
        if (typeof payload.error === 'string') title = payload.error;
        if (typeof payload.message === 'string') detail = payload.message;
        if (Array.isArray(payload.message)) {
          detail = 'La solicitud contiene datos no válidos.';
          errors = payload.message;
        }
        if (payload.errors !== undefined) errors = payload.errors;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const mapped = mapPrismaError(exception);
      status = mapped.status;
      detail = mapped.detail;
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = HttpStatus.BAD_REQUEST;
      detail = 'La consulta a base de datos no es válida.';
      this.logger.error(exception.message);
    } else if (exception instanceof Error) {
      this.logger.error(
        `[${request.requestId ?? 'sin-id'}] ${exception.message}`,
        exception.stack,
      );
    }

    if (status >= 500) {
      this.logger.error(
        `[${request.requestId ?? 'sin-id'}] ${request.method} ${request.originalUrl ?? request.url} → ${status}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const problem: ProblemDetails = {
      type: `https://errors.medpal.ec/${slugify(status)}`,
      title: title ?? TITLES[status] ?? 'Error',
      status,
      detail,
      instance: request.originalUrl ?? request.url,
      requestId: request.requestId,
      tenantId: (request as { tenant?: TenantContext }).tenant?.id,
      ...(errors !== undefined ? { errors } : {}),
    };

    response
      .status(status)
      .type('application/problem+json')
      .json(problem);
  }
}

function mapPrismaError(error: Prisma.PrismaClientKnownRequestError): {
  status: number;
  detail: string;
} {
  const targets = Array.isArray(error.meta?.target)
    ? (error.meta?.target as string[]).join(', ')
    : undefined;

  switch (error.code) {
    case 'P2002':
      return {
        status: HttpStatus.CONFLICT,
        detail: targets
          ? `Ya existe un registro con el mismo valor en: ${targets}.`
          : 'Ya existe un registro con esos datos.',
      };
    case 'P2025':
      return { status: HttpStatus.NOT_FOUND, detail: 'El recurso solicitado no existe.' };
    case 'P2003':
      return {
        status: HttpStatus.CONFLICT,
        detail: 'La operación viola una referencia existente entre datos.',
      };
    case 'P2034':
      return {
        status: HttpStatus.CONFLICT,
        detail: 'La operación compitió con otra y se debe reintentar.',
      };
    default:
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        detail: 'Error de persistencia.',
      };
  }
}

function slugify(status: number): string {
  return (TITLES[status] ?? 'error')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || `http-${status}`;
}
