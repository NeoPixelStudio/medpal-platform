import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface IdempotentRun<T> {
  value: T;
  replayed: boolean;
}

export interface IdempotencyOptions<T> {
  tenantId: string;
  scope: string;
  key?: string | null;
  requestHash: string;
  ttlHours?: number;
  execute: () => Promise<T>;
}

/**
 * Idempotencia persistida en PostgreSQL.
 *
 * - Sin `Idempotency-Key` la operación se ejecuta una vez, sin más.
 * - Con clave, la primera ejecución guarda la respuesta y las repeticiones
 *   devuelven exactamente el mismo resultado.
 * - Si la misma clave se usa con otro cuerpo se responde 409.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(options: IdempotencyOptions<T>): Promise<IdempotentRun<T>> {
    const key = options.key?.trim();
    if (!key) {
      return { value: await options.execute(), replayed: false };
    }
    if (key.length > 128) {
      throw new BadRequestException('Idempotency-Key demasiado larga (máximo 128 caracteres)');
    }

    const where = {
      tenantId_scope_key: {
        tenantId: options.tenantId,
        scope: options.scope,
        key,
      },
    };

    const existing = await this.prisma.idempotencyKey.findUnique({ where });
    if (existing) {
      if (existing.requestHash !== options.requestHash) {
        throw new ConflictException(
          'La Idempotency-Key ya se usó con una solicitud diferente',
        );
      }
      if (existing.status === 'COMPLETED') {
        return { value: existing.response as T, replayed: true };
      }
      throw new ConflictException('Ya hay una solicitud en curso con esta Idempotency-Key');
    }

    const expiresAt = new Date(Date.now() + (options.ttlHours ?? 24) * 60 * 60 * 1000);

    try {
      await this.prisma.idempotencyKey.create({
        data: {
          tenantId: options.tenantId,
          key,
          scope: options.scope,
          requestHash: options.requestHash,
          status: 'IN_PROGRESS',
          expiresAt,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya hay una solicitud en curso con esta Idempotency-Key');
      }
      throw error;
    }

    try {
      const value = await options.execute();
      await this.prisma.idempotencyKey.update({
        where,
        data: {
          status: 'COMPLETED',
          response: value as unknown as Prisma.InputJsonValue,
        },
      });
      return { value, replayed: false };
    } catch (error) {
      // Si falló, liberamos la clave para permitir reintentos.
      await this.prisma.idempotencyKey.delete({ where }).catch(() => undefined);
      throw error;
    }
  }
}
