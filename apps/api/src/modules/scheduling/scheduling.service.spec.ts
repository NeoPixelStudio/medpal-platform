import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConflictException } from '@nestjs/common';
import type { AuthenticatedUser, TenantContext } from '../../common/types';
import type { IdempotencyService } from '../../common/idempotency/idempotency.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CreditsService } from '../credits/credits.service';
import type { PaymentsService } from '../payments/payments.service';
import { DEFAULT_TENANT_SETTINGS } from '../tenants/tenant-settings';
import type { TenantsService } from '../tenants/tenants.service';
import { SchedulingService } from './scheduling.service';

const tenant: TenantContext = {
  id: 't1',
  slug: 'medpal',
  name: 'Medpal',
  timezone: 'America/Guayaquil',
  currency: 'USD',
};

const patient: AuthenticatedUser = {
  userId: 'u1',
  tenantId: 't1',
  roles: [],
  clientId: 'c1',
};

function makeService(medActivo: boolean) {
  const office = {
    id: 'o1',
    doctorId: 'd1',
    tiempoPorClienteMinutos: 30,
    schedules: [],
    doctor: { medActivo, deletedAt: null },
  };

  const tx = {
    $queryRaw: async () => [],
    office: { findFirst: async () => office },
    doctor: { findFirst: async () => ({ medActivo, deletedAt: null }) },
    appointment: { updateMany: async () => ({ count: 0 }), findFirst: async () => null },
  };

  const prisma = {
    office: { findFirst: async () => office },
    appointment: { findMany: async () => [] },
    $transaction: async (fn: (client: unknown) => unknown) => fn(tx),
  };

  const tenants = { getSettings: async () => DEFAULT_TENANT_SETTINGS };
  const idempotency = {
    run: async ({ execute }: { execute: () => Promise<unknown> }) => ({
      value: await execute(),
    }),
  };

  return new SchedulingService(
    prisma as unknown as PrismaService,
    tenants as unknown as TenantsService,
    {} as CreditsService,
    {} as PaymentsService,
    idempotency as unknown as IdempotencyService,
  );
}

describe('SchedulingService y medActivo', () => {
  it('rechaza crear una cita si el médico no recibe citas nuevas', async () => {
    const service = makeService(false);
    await assert.rejects(
      () =>
        service.create(tenant, patient, {
          officeId: 'o1',
          startAt: '2026-12-21T15:00:00.000Z',
        }),
      (error: unknown) =>
        error instanceof ConflictException &&
        /no está recibiendo citas nuevas/.test(error.message),
    );
  });

  it('la disponibilidad no ofrece franjas si el médico no recibe citas nuevas', async () => {
    const service = makeService(false);
    const result = await service.getAvailability(tenant, 'o1', {
      from: '2026-12-21',
      to: '2026-12-22',
    });

    assert.equal(result.acceptingAppointments, false);
    assert.deepEqual(
      result.days.map((day) => day.slots.length),
      [0, 0],
    );
  });

  it('mantiene la disponibilidad si el médico sí recibe citas nuevas', async () => {
    const service = makeService(true);
    const result = await service.getAvailability(tenant, 'o1', {
      from: '2026-12-21',
      to: '2026-12-22',
    });

    assert.equal(result.acceptingAppointments, true);
    assert.equal(result.days.length, 2);
  });
});
