import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActorType,
  AppointmentStatus,
  CreditMovementType,
  Prisma,
  Role,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { dec, money, round2 } from '../../common/money';
import { paged, resolvePagination } from '../../common/pagination';
import {
  addDaysToDateString,
  eachDateInclusive,
  parseDateString,
  parseTimeToMinutes,
  partsInTimeZone,
  zonedTimeToUtc,
} from '../../common/time';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import type { AuthenticatedUser, TenantContext } from '../../common/types';
import { PrismaService } from '../../prisma/prisma.service';
import { CreditsService } from '../credits/credits.service';
import { PaymentsService } from '../payments/payments.service';
import { TenantsService } from '../tenants/tenants.service';
import type { TenantSettings } from '../tenants/tenant-settings';
import {
  assertDoctorAcceptsAppointments,
  doctorAcceptsAppointments,
} from './doctor-acceptance';
import type {
  AvailabilityQueryDto,
  CancelDto,
  CreateAppointmentDto,
  MyAppointmentsQueryDto,
  RescheduleDto,
} from './dto/scheduling.dto';

type Tx = Prisma.TransactionClient;

const MAX_AVAILABILITY_DAYS = 31;
const DEFAULT_AVAILABILITY_DAYS = 7;

const appointmentInclude = {
  office: {
    select: {
      id: true,
      nombre: true,
      direccion: true,
      ciudad: true,
      tiempoPorClienteMinutos: true,
      schedules: { where: { active: true } },
      institution: { select: { id: true, nombre: true, logoImg: true } },
    },
  },
  doctor: { select: { id: true, nombres: true, apellidos: true, fotoNombre: true } },
  service: { select: { id: true, nombre: true, precio: true } },
  specialty: { select: { id: true, nombre: true } },
} satisfies Prisma.AppointmentInclude;

type AppointmentRow = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

@Injectable()
export class SchedulingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenants: TenantsService,
    private readonly credits: CreditsService,
    private readonly payments: PaymentsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  // ─────────────────────────── Disponibilidad ───────────────────────────

  async getAvailability(tenant: TenantContext, officeId: string, query: AvailabilityQueryDto) {
    const from = query.from;
    const to = query.to ?? addDaysToDateString(from, DEFAULT_AVAILABILITY_DAYS - 1);

    if (to < from) {
      throw new BadRequestException('El rango de fechas es inválido');
    }
    const dates = eachDateInclusive(from, to);
    if (dates.length > MAX_AVAILABILITY_DAYS) {
      throw new BadRequestException(
        `El rango de disponibilidad no puede superar ${MAX_AVAILABILITY_DAYS} días`,
      );
    }

    const office = await this.prisma.office.findFirst({
      where: { id: officeId, tenantId: tenant.id, deletedAt: null },
      include: {
        schedules: { where: { active: true } },
        doctor: { select: { medActivo: true, deletedAt: true } },
      },
    });
    if (!office) {
      throw new NotFoundException('Oficina no encontrada');
    }

    const acceptingAppointments = doctorAcceptsAppointments(office.doctor);
    if (!acceptingAppointments) {
      // El médico está visible en el catálogo, pero no recibe citas nuevas.
      return {
        officeId: office.id,
        timezone: tenant.timezone,
        durationMinutes: normalizeDuration(office.tiempoPorClienteMinutos),
        from,
        to,
        acceptingAppointments: false,
        days: dates.map((date) => ({ date, slots: [] })),
      };
    }

    const settings = await this.tenants.getSettings(tenant.id);
    const duration = normalizeDuration(office.tiempoPorClienteMinutos);
    const now = new Date();
    const earliestStart = new Date(now.getTime() + settings.minLeadMinutes * 60_000);

    const firstDay = parseLocalDate(from);
    const lastDayPlusOne = parseLocalDate(addDaysToDateString(to, 1));
    const rangeStart = zonedTimeToUtc(
      firstDay.year,
      firstDay.month,
      firstDay.day,
      0,
      0,
      tenant.timezone,
    );
    const rangeEnd = zonedTimeToUtc(
      lastDayPlusOne.year,
      lastDayPlusOne.month,
      lastDayPlusOne.day,
      0,
      0,
      tenant.timezone,
    );

    const activeAppointments = await this.prisma.appointment.findMany({
      where: {
        tenantId: tenant.id,
        officeId: office.id,
        startAt: { gte: rangeStart, lt: rangeEnd },
        OR: [
          { status: AppointmentStatus.APPROVED },
          {
            status: AppointmentStatus.PENDING_PAYMENT,
            OR: [
              { paymentDeadlineAt: null },
              { paymentDeadlineAt: { gt: now } },
            ],
          },
        ],
      },
      select: { startAt: true },
    });
    const taken = new Set(activeAppointments.map((item) => item.startAt.getTime()));

    const days = dates.map((date) => {
      const { year, month, day } = parseLocalDate(date);
      const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      const schedules = office.schedules.filter((schedule) => schedule.dayOfWeek === weekday);
      const slots: Array<{ startAt: string; endAt: string; available: boolean }> = [];

      for (const schedule of schedules) {
        const startMinutes = parseTimeToMinutes(schedule.startTime);
        const endMinutes = parseTimeToMinutes(schedule.endTime);
        if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) {
          continue;
        }
        const step = Math.max(5, schedule.slotMinutes || duration);

        for (let minute = startMinutes; minute + duration <= endMinutes; minute += step) {
          const startAt = zonedTimeToUtc(
            year,
            month,
            day,
            Math.floor(minute / 60),
            minute % 60,
            tenant.timezone,
          );
          const endAt = new Date(startAt.getTime() + duration * 60_000);
          const available =
            startAt.getTime() >= earliestStart.getTime() &&
            !taken.has(startAt.getTime());
          slots.push({
            startAt: startAt.toISOString(),
            endAt: endAt.toISOString(),
            available,
          });
        }
      }

      slots.sort((a, b) => a.startAt.localeCompare(b.startAt));
      return { date, slots };
    });

    return {
      officeId: office.id,
      timezone: tenant.timezone,
      durationMinutes: duration,
      from,
      to,
      acceptingAppointments: true,
      days,
    };
  }

  // ─────────────────────────── Reserva ───────────────────────────

  async create(
    tenant: TenantContext,
    user: AuthenticatedUser,
    dto: CreateAppointmentDto,
    idempotencyKey?: string,
  ) {
    if (!user.clientId) {
      throw new ForbiddenException('Esta acción requiere un perfil de paciente');
    }
    const startAt = parseInstant(dto.startAt);

    const requestHash = createHash('sha256')
      .update(JSON.stringify({ clientId: user.clientId, ...dto }))
      .digest('hex');

    const result = await this.idempotency.run({
      tenantId: tenant.id,
      scope: 'appointments.create',
      key: idempotencyKey,
      requestHash,
      execute: () =>
        this.prisma.$transaction((tx) =>
          this.createInside(tx, tenant, user, dto, startAt),
        ),
    });

    return result.value;
  }

  private async createInside(
    tx: Tx,
    tenant: TenantContext,
    user: AuthenticatedUser,
    dto: CreateAppointmentDto,
    startAt: Date,
  ) {
    const clientId = user.clientId as string;
    const settings = await this.tenants.getSettings(tenant.id);

    await lockSlot(tx, dto.officeId, startAt);

    const office = await tx.office.findFirst({
      where: { id: dto.officeId, tenantId: tenant.id, deletedAt: null },
      include: { schedules: { where: { active: true } } },
    });
    if (!office) {
      throw new NotFoundException('Oficina no encontrada');
    }
    if (!office.doctorId) {
      throw new BadRequestException('La oficina no tiene un médico asignado');
    }

    const doctor = await tx.doctor.findFirst({
      where: { id: office.doctorId, tenantId: tenant.id, deletedAt: null },
      select: { medActivo: true, deletedAt: true },
    });
    assertDoctorAcceptsAppointments(doctor);

    const duration = normalizeDuration(office.tiempoPorClienteMinutos);
    assertWithinSchedule(office.schedules, startAt, duration, tenant.timezone);

    const now = new Date();
    if (startAt.getTime() < now.getTime() + settings.minLeadMinutes * 60_000) {
      throw new ConflictException('La franja seleccionada ya no está disponible');
    }

    await assertNoConflict(tx, tenant.id, office.id, startAt, undefined, now);

    const client = await tx.client.findFirst({
      where: { id: clientId, tenantId: tenant.id, deletedAt: null },
      select: { id: true, descuento: true, primeraCompra: true },
    });
    if (!client) {
      throw new NotFoundException('Paciente no encontrado');
    }

    let price = dec(office.costoConsulta);
    let serviceId: string | null = null;
    if (dto.serviceId) {
      const service = await tx.service.findFirst({
        where: {
          id: dto.serviceId,
          tenantId: tenant.id,
          doctorId: office.doctorId,
          deletedAt: null,
        },
        select: { id: true, precio: true },
      });
      if (!service) {
        throw new BadRequestException('El servicio no pertenece al médico de esta oficina');
      }
      price = dec(service.precio);
      serviceId = service.id;
    }

    if (dto.specialtyId) {
      const specialty = await tx.specialty.findFirst({
        where: { id: dto.specialtyId, tenantId: tenant.id, deletedAt: null },
        select: { id: true },
      });
      if (!specialty) {
        throw new BadRequestException('Especialidad no válida');
      }
    }

    const discountPercent = Math.max(
      Number(client.descuento ?? 0),
      office.afiliacion ? settings.affiliateDiscountPercent : 0,
    );
    const discount = round2(price.mul(discountPercent).div(100));
    const netBeforeCredits = price.minus(discount);

    const creditsToUse = await this.resolveCredits(
      tx,
      clientId,
      settings,
      netBeforeCredits,
      dto,
    );

    const creditsMoney = creditsToUse.mul(settings.creditValue);
    const totalToPay = netBeforeCredits.minus(creditsMoney);
    const status = totalToPay.lessThanOrEqualTo(0)
      ? AppointmentStatus.APPROVED
      : AppointmentStatus.PENDING_PAYMENT;

    let paymentDeadlineAt: Date | null = null;
    if (status === AppointmentStatus.PENDING_PAYMENT) {
      const candidate = new Date(
        Math.min(
          now.getTime() + settings.paymentDeadlineHours * 3_600_000,
          startAt.getTime() - 3_600_000,
        ),
      );
      if (candidate.getTime() <= now.getTime()) {
        throw new ConflictException(
          'La cita está demasiado cerca en el tiempo para reservarse con pago en línea',
        );
      }
      paymentDeadlineAt = candidate;
    }

    const endAt = new Date(startAt.getTime() + duration * 60_000);

    const appointment = await tx.appointment.create({
      data: {
        tenantId: tenant.id,
        officeId: office.id,
        clientId,
        doctorId: office.doctorId,
        serviceId,
        specialtyId: dto.specialtyId,
        startAt,
        endAt,
        channel: 'APP',
        status,
        price,
        discount,
        creditsUsed: creditsToUse,
        phoneNumber: dto.phoneNumber,
        thirdPartyDocument: dto.thirdPartyDocument,
        thirdPartyName: dto.thirdPartyName,
        paymentDeadlineAt,
        createdByUserId: user.userId,
      },
      include: appointmentInclude,
    });

    if (creditsToUse.greaterThan(0)) {
      await this.credits.apply(tx, {
        tenantId: tenant.id,
        clientId,
        type: CreditMovementType.APPOINTMENT_USE,
        amount: creditsToUse.negated(),
        referenceType: 'appointment',
        referenceId: appointment.id,
        description: 'Uso de créditos en cita',
        actor: { type: ActorType.USER, id: user.userId },
      });
    }

    await tx.appointmentStatusHistory.create({
      data: {
        appointmentId: appointment.id,
        toStatus: status,
        reason: 'Cita creada',
        actorType: ActorType.USER,
        actorId: user.userId,
      },
    });

    return this.toView(appointment, settings);
  }

  // ─────────────────────────── Consultas ───────────────────────────

  async listMine(
    tenant: TenantContext,
    user: AuthenticatedUser,
    query: MyAppointmentsQueryDto,
  ) {
    if (!user.clientId) {
      throw new ForbiddenException('Esta acción requiere un perfil de paciente');
    }
    const { page, pageSize, skip, take } = resolvePagination(query);
    const settings = await this.tenants.getSettings(tenant.id);

    let startAtFilter: Prisma.DateTimeFilter | undefined;
    if (query.from || query.to) {
      startAtFilter = {};
      if (query.from) {
        const from = parseLocalDate(query.from);
        startAtFilter.gte = zonedTimeToUtc(from.year, from.month, from.day, 0, 0, tenant.timezone);
      }
      if (query.to) {
        const next = parseLocalDate(addDaysToDateString(query.to, 1));
        startAtFilter.lt = zonedTimeToUtc(next.year, next.month, next.day, 0, 0, tenant.timezone);
      }
    }

    const where: Prisma.AppointmentWhereInput = {
      tenantId: tenant.id,
      clientId: user.clientId,
      ...(query.status ? { status: query.status } : {}),
      ...(startAtFilter ? { startAt: startAtFilter } : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        include: appointmentInclude,
        orderBy: { startAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.appointment.count({ where }),
    ]);

    return paged(
      rows.map((row) => this.toView(row, settings)),
      total,
      page,
      pageSize,
    );
  }

  async getOne(tenant: TenantContext, user: AuthenticatedUser, appointmentId: string) {
    const settings = await this.tenants.getSettings(tenant.id);
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, tenantId: tenant.id },
      include: appointmentInclude,
    });
    if (!appointment) {
      throw new NotFoundException('Cita no encontrada');
    }
    this.assertCanManage(appointment, user);
    return this.toView(appointment, settings);
  }

  // ─────────────────────────── Cancelación y reagendamiento ───────────────────────────

  async cancel(
    tenant: TenantContext,
    user: AuthenticatedUser,
    appointmentId: string,
    dto: CancelDto,
  ) {
    const settings = await this.tenants.getSettings(tenant.id);

    return this.prisma.$transaction(async (tx) => {
      await lockAppointment(tx, appointmentId);
      const appointment = await tx.appointment.findFirst({
        where: { id: appointmentId, tenantId: tenant.id },
        include: appointmentInclude,
      });
      if (!appointment) {
        throw new NotFoundException('Cita no encontrada');
      }
      this.assertCanManage(appointment, user);

      if (
        appointment.status !== AppointmentStatus.PENDING_PAYMENT &&
        appointment.status !== AppointmentStatus.APPROVED
      ) {
        throw new ConflictException('La cita ya no se puede cancelar');
      }

      const now = new Date();
      if (appointment.clientId === user.clientId) {
        const hoursUntilStart = (appointment.startAt.getTime() - now.getTime()) / 3_600_000;
        if (hoursUntilStart < settings.cancellationWindowHours) {
          throw new ConflictException(
            `No se puede cancelar con menos de ${settings.cancellationWindowHours} horas de antelación`,
          );
        }
      }

      const updated = await tx.appointment.update({
        where: { id: appointment.id },
        data: {
          status: AppointmentStatus.CANCELLED,
          available: false,
          unavailabilityReason: dto.reason ?? 'Cancelada',
        },
        include: appointmentInclude,
      });

      if (dec(appointment.creditsUsed).greaterThan(0)) {
        await this.credits.apply(tx, {
          tenantId: tenant.id,
          clientId: appointment.clientId,
          type: CreditMovementType.REFUND,
          amount: dec(appointment.creditsUsed),
          referenceType: 'appointment',
          referenceId: appointment.id,
          description: 'Reembolso de créditos por cancelación',
          actor: { type: ActorType.USER, id: user.userId },
        });
      }

      await this.payments.refundAppointment(tx, appointment.id);

      await tx.appointmentStatusHistory.create({
        data: {
          appointmentId: appointment.id,
          fromStatus: appointment.status,
          toStatus: AppointmentStatus.CANCELLED,
          reason: dto.reason ?? 'Cancelada por el usuario',
          actorType: ActorType.USER,
          actorId: user.userId,
        },
      });

      return this.toView(updated, settings);
    });
  }

  async reschedule(
    tenant: TenantContext,
    user: AuthenticatedUser,
    appointmentId: string,
    dto: RescheduleDto,
  ) {
    const settings = await this.tenants.getSettings(tenant.id);
    const newStart = parseInstant(dto.startAt);

    return this.prisma.$transaction(async (tx) => {
      await lockAppointment(tx, appointmentId);
      const appointment = await tx.appointment.findFirst({
        where: { id: appointmentId, tenantId: tenant.id },
        include: appointmentInclude,
      });
      if (!appointment) {
        throw new NotFoundException('Cita no encontrada');
      }
      this.assertCanManage(appointment, user);

      if (
        appointment.status !== AppointmentStatus.PENDING_PAYMENT &&
        appointment.status !== AppointmentStatus.APPROVED
      ) {
        throw new ConflictException('La cita ya no se puede reagendar');
      }
      if (appointment.rescheduleCount >= settings.maxReschedules) {
        throw new ConflictException(
          `Se alcanzó el límite de ${settings.maxReschedules} reagendamiento(s)`,
        );
      }

      const now = new Date();
      const hoursUntilStart = (appointment.startAt.getTime() - now.getTime()) / 3_600_000;
      if (hoursUntilStart < settings.cancellationWindowHours) {
        throw new ConflictException(
          `No se puede reagendar con menos de ${settings.cancellationWindowHours} horas de antelación`,
        );
      }
      if (Math.abs(newStart.getTime() - appointment.startAt.getTime()) < 60_000) {
        throw new BadRequestException('La nueva fecha es igual a la actual');
      }
      if (newStart.getTime() < now.getTime() + settings.minLeadMinutes * 60_000) {
        throw new ConflictException('La nueva franja ya no está disponible');
      }

      const duration = normalizeDuration(appointment.office.tiempoPorClienteMinutos);
      assertWithinSchedule(
        appointment.office.schedules,
        newStart,
        duration,
        tenant.timezone,
      );

      await lockSlot(tx, appointment.officeId, newStart);
      await assertNoConflict(tx, tenant.id, appointment.officeId, newStart, appointment.id, now);

      const endAt = new Date(newStart.getTime() + duration * 60_000);

      let paymentDeadlineAt = appointment.paymentDeadlineAt;
      if (appointment.status === AppointmentStatus.PENDING_PAYMENT) {
        const candidate = new Date(Math.min(
          (appointment.paymentDeadlineAt ?? now).getTime(),
          newStart.getTime() - 3_600_000,
        ));
        if (candidate.getTime() <= now.getTime()) {
          throw new ConflictException(
            'La nueva franja no deja tiempo suficiente para completar el pago',
          );
        }
        paymentDeadlineAt = candidate;
      }

      const updated = await tx.appointment.update({
        where: { id: appointment.id },
        data: {
          startAt: newStart,
          endAt,
          rescheduleCount: { increment: 1 },
          paymentDeadlineAt,
        },
        include: appointmentInclude,
      });

      await tx.appointmentStatusHistory.create({
        data: {
          appointmentId: appointment.id,
          fromStatus: appointment.status,
          toStatus: appointment.status,
          reason: `Reagendada de ${appointment.startAt.toISOString()} a ${newStart.toISOString()}`,
          actorType: ActorType.USER,
          actorId: user.userId,
        },
      });

      return this.toView(updated, settings);
    });
  }

  // ─────────────────────────── Helpers ───────────────────────────

  private async resolveCredits(
    tx: Tx,
    clientId: string,
    settings: TenantSettings,
    netBeforeCredits: Prisma.Decimal,
    dto: CreateAppointmentDto,
  ): Promise<Prisma.Decimal> {
    if (!dto.useCredits) {
      return dec(0);
    }
    if (settings.creditValue <= 0) {
      throw new BadRequestException('El uso de créditos no está configurado');
    }

    const maxCredits = netBeforeCredits
      .div(settings.creditValue)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);

    let requested =
      dto.creditsToUse !== undefined ? dec(dto.creditsToUse) : maxCredits;

    const account = await tx.creditAccount.findUnique({
      where: { clientId },
      select: { balance: true },
    });
    const balance = dec(account?.balance ?? 0);

    if (requested.greaterThan(balance)) {
      if (dto.creditsToUse !== undefined) {
        throw new ConflictException('Saldo de créditos insuficiente');
      }
      requested = balance;
    }
    if (requested.greaterThan(maxCredits)) {
      requested = maxCredits;
    }
    if (requested.lessThanOrEqualTo(0)) {
      throw new ConflictException('No hay saldo o monto suficiente para aplicar créditos');
    }

    return requested;
  }

  private assertCanManage(appointment: AppointmentRow, user: AuthenticatedUser): void {
    const isOwner = Boolean(user.clientId) && appointment.clientId === user.clientId;
    const isDoctor = Boolean(user.doctorId) && appointment.doctorId === user.doctorId;
    const isStaff =
      user.roles.includes(Role.ROLE_ADMIN) || user.roles.includes(Role.ROLE_SUPPORT);

    if (!isOwner && !isDoctor && !isStaff) {
      throw new ForbiddenException('No tienes acceso a esta cita');
    }
  }

  private toView(appointment: AppointmentRow, settings: TenantSettings) {
    const creditsMoney = dec(appointment.creditsUsed).mul(settings.creditValue);
    const totalToPay = dec(appointment.price)
      .minus(appointment.discount)
      .minus(creditsMoney);
    const now = Date.now();
    const hoursUntilStart = (appointment.startAt.getTime() - now) / 3_600_000;
    const cancellable =
      (appointment.status === AppointmentStatus.PENDING_PAYMENT ||
        appointment.status === AppointmentStatus.APPROVED) &&
      hoursUntilStart >= settings.cancellationWindowHours;

    return {
      id: appointment.id,
      status: appointment.status,
      startAt: appointment.startAt,
      endAt: appointment.endAt,
      createdAt: appointment.createdAt,
      channel: appointment.channel,
      type: appointment.type,
      price: money(appointment.price),
      discount: money(appointment.discount),
      creditsUsed: money(appointment.creditsUsed),
      creditsValue: settings.creditValue,
      totalToPay: money(totalToPay.isNegative() ? 0 : totalToPay),
      currency: 'USD',
      paymentDeadlineAt: appointment.paymentDeadlineAt,
      rescheduleCount: appointment.rescheduleCount,
      maxReschedules: settings.maxReschedules,
      canCancel: cancellable,
      canReschedule: cancellable && appointment.rescheduleCount < settings.maxReschedules,
      office: {
        id: appointment.office.id,
        nombre: appointment.office.nombre,
        direccion: appointment.office.direccion,
        ciudad: appointment.office.ciudad,
        institution: appointment.office.institution,
      },
      doctor: appointment.doctor,
      service: appointment.service
        ? {
            id: appointment.service.id,
            nombre: appointment.service.nombre,
            precio: money(appointment.service.precio),
          }
        : null,
      specialty: appointment.specialty,
      phoneNumber: appointment.phoneNumber,
      thirdPartyName: appointment.thirdPartyName,
    };
  }
}

function parseLocalDate(value: string): { year: number; month: number; day: number } {
  try {
    return parseDateString(value);
  } catch {
    throw new BadRequestException(`Fecha inválida: ${value} (se espera YYYY-MM-DD)`);
  }
}

function parseInstant(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('Fecha y hora inválidas');
  }
  return date;
}

function normalizeDuration(minutes: number): number {
  return Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 240) : 30;
}

// `pg_advisory_xact_lock` devuelve `void`, que Prisma no puede deserializar en
// `$queryRaw` («Failed to deserialize column of type 'void'»). Compararlo con
// `IS NULL` mantiene la llamada (es volátil) y devuelve un booleano simple.
async function lockSlot(tx: Tx, officeId: string, startAt: Date): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${officeId}:${startAt.toISOString()}`})::bigint) IS NULL AS locked`;
}

async function lockAppointment(tx: Tx, appointmentId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${appointmentId})::bigint) IS NULL AS locked`;
}

async function assertNoConflict(
  tx: Tx,
  tenantId: string,
  officeId: string,
  startAt: Date,
  excludeId: string | undefined,
  now: Date,
): Promise<void> {
  // Libera pendientes de pago ya vencidas en esta franja para que el índice
  // único parcial no bloquee una reserva válida si el barrido aún no corrió.
  await tx.appointment.updateMany({
    where: {
      tenantId,
      officeId,
      startAt,
      status: AppointmentStatus.PENDING_PAYMENT,
      paymentDeadlineAt: { lt: now },
    },
    data: { status: AppointmentStatus.EXPIRED, available: false },
  });

  const conflict = await tx.appointment.findFirst({
    where: {
      tenantId,
      officeId,
      startAt,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: [
        { status: AppointmentStatus.APPROVED },
        { status: AppointmentStatus.ATTENDED },
        {
          status: AppointmentStatus.PENDING_PAYMENT,
          OR: [{ paymentDeadlineAt: null }, { paymentDeadlineAt: { gt: now } }],
        },
      ],
    },
    select: { id: true },
  });
  if (conflict) {
    throw new ConflictException('La franja ya está reservada');
  }
}

function assertWithinSchedule(
  schedules: Array<{
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    slotMinutes: number;
    active: boolean;
  }>,
  startAt: Date,
  durationMinutes: number,
  timeZone: string,
): void {
  const parts = partsInTimeZone(startAt, timeZone);
  const startMinutes = parts.hour * 60 + parts.minute;

  const candidates = schedules.filter(
    (schedule) => schedule.active && schedule.dayOfWeek === parts.weekday,
  );

  for (const schedule of candidates) {
    const scheduleStart = parseTimeToMinutes(schedule.startTime);
    const scheduleEnd = parseTimeToMinutes(schedule.endTime);
    if (scheduleStart === null || scheduleEnd === null) continue;
    if (startMinutes < scheduleStart || startMinutes + durationMinutes > scheduleEnd) {
      continue;
    }
    const step = Math.max(1, schedule.slotMinutes);
    if ((startMinutes - scheduleStart) % step !== 0) {
      throw new BadRequestException('La franja no está alineada con la agenda del médico');
    }
    return;
  }

  throw new ConflictException('La franja no está dentro del horario de atención');
}
