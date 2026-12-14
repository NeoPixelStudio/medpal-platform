import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppointmentStatus, CreditMovementType } from '@prisma/client';
import { dec } from '../../common/money';
import { PrismaService } from '../../prisma/prisma.service';
import { CreditsService } from '../credits/credits.service';

const SWEEP_INTERVAL_MS = 60_000;
const BATCH_SIZE = 50;

/**
 * Expira citas pendientes de pago cuyo plazo venció y devuelve los créditos.
 *
 * En producción este barrido debe vivir en un worker (BullMQ) para que no
 * dependa de que haya una sola instancia. Se deja aquí, desactivado por
 * defecto, para que el entorno local se comporte igual.
 */
@Injectable()
export class AppointmentExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppointmentExpiryService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly credits: CreditsService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.get<boolean>('jobs.enabled')) {
      this.logger.log('Barrido de expiración desactivado (ENABLE_INPROCESS_JOBS != true)');
      return;
    }
    this.timer = setInterval(() => {
      void this.sweep();
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
    this.logger.log('Barrido de expiración de citas activo (cada 60 s)');
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  private async sweep(): Promise<void> {
    if (this.running) return;
    this.running = true;

    try {
      const now = new Date();
      const stale = await this.prisma.appointment.findMany({
        where: {
          status: AppointmentStatus.PENDING_PAYMENT,
          paymentDeadlineAt: { not: null, lt: now },
        },
        orderBy: { paymentDeadlineAt: 'asc' },
        take: BATCH_SIZE,
        select: { id: true },
      });

      for (const item of stale) {
        await this.expireOne(item.id, now).catch((error) => {
          this.logger.error(`No se pudo expirar la cita ${item.id}`, error as Error);
        });
      }
    } catch (error) {
      this.logger.error('Fallo el barrido de citas', error as Error);
    } finally {
      this.running = false;
    }
  }

  private async expireOne(appointmentId: string, now: Date): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${appointmentId})::bigint)`;

      const appointment = await tx.appointment.findFirst({
        where: { id: appointmentId, status: AppointmentStatus.PENDING_PAYMENT },
        select: {
          id: true,
          tenantId: true,
          clientId: true,
          creditsUsed: true,
          paymentDeadlineAt: true,
        },
      });

      if (
        !appointment ||
        !appointment.paymentDeadlineAt ||
        appointment.paymentDeadlineAt.getTime() >= now.getTime()
      ) {
        return;
      }

      await tx.appointment.update({
        where: { id: appointment.id },
        data: { status: AppointmentStatus.EXPIRED, available: false },
      });

      if (dec(appointment.creditsUsed).greaterThan(0)) {
        await this.credits.apply(tx, {
          tenantId: appointment.tenantId,
          clientId: appointment.clientId,
          type: CreditMovementType.REFUND,
          amount: dec(appointment.creditsUsed),
          referenceType: 'appointment',
          referenceId: appointment.id,
          description: 'Devolución de créditos por expiración de pago',
        });
      }

      await tx.appointmentStatusHistory.create({
        data: {
          appointmentId: appointment.id,
          fromStatus: AppointmentStatus.PENDING_PAYMENT,
          toStatus: AppointmentStatus.EXPIRED,
          reason: 'Plazo de pago vencido',
          actorType: 'SYSTEM',
        },
      });
    });
  }
}
