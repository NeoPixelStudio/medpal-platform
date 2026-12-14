import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AppointmentStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { dec, money } from '../../common/money';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantsService } from '../tenants/tenants.service';
import { CreditsService } from '../credits/credits.service';
import type { PaymentWebhookDto } from './dto/payments.dto';

type Tx = Prisma.TransactionClient;

interface PaymentViewSource {
  id: string;
  status: PaymentStatus;
  provider: PaymentProvider;
  amount: Prisma.Decimal;
  currency: string;
  providerTransactionId: string | null;
  createdAt: Date;
  paidAt: Date | null;
  refundedAt: Date | null;
  appointmentId: string | null;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenants: TenantsService,
    private readonly credits: CreditsService,
    private readonly config: ConfigService,
  ) {}

  // ─────────────────────────── Intenciones ───────────────────────────

  async createAppointmentIntent(tenantId: string, clientId: string, appointmentId: string) {
    if (!clientId) {
      throw new ForbiddenException('Esta acción requiere un perfil de paciente');
    }

    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, tenantId, clientId },
      select: {
        id: true,
        status: true,
        startAt: true,
        price: true,
        discount: true,
        creditsUsed: true,
        paymentDeadlineAt: true,
      },
    });

    if (!appointment) {
      throw new NotFoundException('Cita no encontrada');
    }
    if (appointment.status !== AppointmentStatus.PENDING_PAYMENT) {
      throw new ConflictException('La cita no está pendiente de pago');
    }
    if (appointment.paymentDeadlineAt && appointment.paymentDeadlineAt < new Date()) {
      throw new ConflictException('El plazo de pago de la cita expiró');
    }

    const settings = await this.tenants.getSettings(tenantId);
    const creditsMoney = dec(appointment.creditsUsed).mul(settings.creditValue);
    const amount = dec(appointment.price)
      .minus(appointment.discount)
      .minus(creditsMoney)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

    if (amount.lessThanOrEqualTo(0)) {
      throw new ConflictException('La cita no requiere pago adicional');
    }

    const existing = await this.prisma.payment.findUnique({
      where: { appointmentId },
      select: {
        id: true,
        status: true,
        provider: true,
        amount: true,
        currency: true,
        providerTransactionId: true,
        createdAt: true,
        paidAt: true,
        refundedAt: true,
        appointmentId: true,
      },
    });

    if (existing && (existing.status === PaymentStatus.PENDING || existing.status === PaymentStatus.AUTHORIZED)) {
      return this.intentResponse(existing);
    }

    const payment = existing
      ? await this.prisma.payment.update({
          where: { id: existing.id },
          data: {
            status: PaymentStatus.PENDING,
            amount,
            idempotencyKey: `appt:${appointment.id}:${randomUUID()}`,
            providerTransactionId: null,
            paidAt: null,
            refundedAt: null,
            paymentInfo: JSON.stringify({ appointmentId: appointment.id }),
          },
          select: {
            id: true,
            status: true,
            provider: true,
            amount: true,
            currency: true,
            providerTransactionId: true,
            createdAt: true,
            paidAt: true,
            refundedAt: true,
            appointmentId: true,
          },
        })
      : await this.prisma.payment.create({
          data: {
            tenantId,
            appointmentId: appointment.id,
            clientId,
            provider: PaymentProvider.PAYPHONE,
            amount,
            currency: 'USD',
            status: PaymentStatus.PENDING,
            idempotencyKey: `appt:${appointment.id}:${randomUUID()}`,
            paymentInfo: JSON.stringify({ appointmentId: appointment.id }),
          },
          select: {
            id: true,
            status: true,
            provider: true,
            amount: true,
            currency: true,
            providerTransactionId: true,
            createdAt: true,
            paidAt: true,
            refundedAt: true,
            appointmentId: true,
          },
        });

    return this.intentResponse(payment);
  }

  async createCreditPackageIntent(tenantId: string, clientId: string, packageId: string) {
    if (!clientId) {
      throw new ForbiddenException('Esta acción requiere un perfil de paciente');
    }

    const creditPackage = await this.prisma.creditPackage.findFirst({
      where: { id: packageId, tenantId, active: true },
      select: { id: true, name: true, credits: true, price: true },
    });
    if (!creditPackage) {
      throw new NotFoundException('Paquete de créditos no encontrado');
    }

    const payment = await this.prisma.payment.create({
      data: {
        tenantId,
        clientId,
        provider: PaymentProvider.PAYPHONE,
        amount: creditPackage.price,
        currency: 'USD',
        status: PaymentStatus.PENDING,
        idempotencyKey: `pkg:${creditPackage.id}:${clientId}:${randomUUID()}`,
        paymentInfo: JSON.stringify({
          packageId: creditPackage.id,
          packageName: creditPackage.name,
          credits: creditPackage.credits,
        }),
      },
      select: {
        id: true,
        status: true,
        provider: true,
        amount: true,
        currency: true,
        providerTransactionId: true,
        createdAt: true,
        paidAt: true,
        refundedAt: true,
        appointmentId: true,
      },
    });

    return {
      ...this.intentResponse(payment),
      package: {
        id: creditPackage.id,
        name: creditPackage.name,
        credits: creditPackage.credits,
      },
    };
  }

  async getPayment(tenantId: string, clientId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, tenantId, ...(clientId ? { clientId } : {}) },
      select: {
        id: true,
        status: true,
        provider: true,
        amount: true,
        currency: true,
        providerTransactionId: true,
        createdAt: true,
        paidAt: true,
        refundedAt: true,
        appointmentId: true,
        appointment: { select: { id: true, startAt: true, status: true } },
      },
    });
    if (!payment) {
      throw new NotFoundException('Pago no encontrado');
    }
    return this.toPaymentView(payment, payment.appointment);
  }

  // ─────────────────────────── Webhook ───────────────────────────

  async handleWebhook(dto: PaymentWebhookDto, rawBody?: Buffer, signature?: string) {
    this.verifySignature(rawBody, signature);

    if (!dto.paymentId && !dto.providerTransactionId) {
      throw new BadRequestException('El evento debe incluir paymentId o providerTransactionId');
    }

    const payment = await this.prisma.payment.findFirst({
      where: {
        OR: [
          ...(dto.paymentId ? [{ id: dto.paymentId }] : []),
          ...(dto.providerTransactionId
            ? [{ providerTransactionId: dto.providerTransactionId }]
            : []),
        ],
      },
      select: {
        id: true,
        tenantId: true,
        clientId: true,
        status: true,
        amount: true,
        appointmentId: true,
        paymentInfo: true,
        providerTransactionId: true,
      },
    });

    if (!payment) {
      throw new NotFoundException('Pago no encontrado');
    }

    if (dto.amount !== undefined && dto.amount > 0) {
      const expected = money(payment.amount);
      if (Math.abs(dto.amount - expected) > 0.01) {
        this.logger.warn(
          `Webhook con monto distinto para pago ${payment.id}: ${dto.amount} vs ${expected}`,
        );
      }
    }

    const targetStatus = mapWebhookStatus(dto.status);
    if (payment.status === targetStatus) {
      return { ok: true, alreadyProcessed: true, paymentId: payment.id };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // Reclamo atómico: solo un webhook puede mover el pago a este estado.
      const claimed = await tx.payment.updateMany({
        where: { id: payment.id, status: payment.status },
        data: {
          status: targetStatus,
          providerTransactionId:
            dto.providerTransactionId ?? payment.providerTransactionId ?? undefined,
          paidAt:
            targetStatus === PaymentStatus.PAID ? new Date() : undefined,
          refundedAt:
            targetStatus === PaymentStatus.REFUNDED ? new Date() : undefined,
          rawPayload: { ...dto } as Prisma.InputJsonValue,
        },
      });

      if (claimed.count === 0) {
        return { ok: true, alreadyProcessed: true, paymentId: payment.id };
      }

      if (targetStatus === PaymentStatus.PAID) {
        if (payment.appointmentId) {
          await this.approveAppointment(tx, payment.appointmentId);
        } else {
          await this.grantPackageCredits(tx, payment);
        }
      }

      return { ok: true, alreadyProcessed: false, paymentId: payment.id, status: targetStatus };
    });

    return result;
  }

  /** Reembolso lógico del pago asociado a una cita (usado al cancelar). */
  async refundAppointment(tx: Tx, appointmentId: string): Promise<boolean> {
    const payment = await tx.payment.findUnique({
      where: { appointmentId },
      select: { id: true, status: true },
    });
    if (!payment) return false;
    if (
      payment.status !== PaymentStatus.PAID &&
      payment.status !== PaymentStatus.AUTHORIZED
    ) {
      return false;
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.REFUNDED,
        refundedAt: new Date(),
        paymentInfo: 'Reembolso por cancelación de cita',
      },
    });
    return true;
  }

  // ─────────────────────────── Internos ───────────────────────────

  private async approveAppointment(tx: Tx, appointmentId: string): Promise<void> {
    const appointment = await tx.appointment.findUnique({
      where: { id: appointmentId },
      select: { id: true, status: true },
    });
    if (!appointment || appointment.status !== AppointmentStatus.PENDING_PAYMENT) {
      return;
    }

    await tx.appointment.update({
      where: { id: appointment.id },
      data: { status: AppointmentStatus.APPROVED, paymentDeadlineAt: null },
    });
    await tx.appointmentStatusHistory.create({
      data: {
        appointmentId: appointment.id,
        fromStatus: AppointmentStatus.PENDING_PAYMENT,
        toStatus: AppointmentStatus.APPROVED,
        reason: 'Pago confirmado',
        actorType: 'SYSTEM',
      },
    });
  }

  private async grantPackageCredits(
    tx: Tx,
    payment: { id: string; tenantId: string; clientId: string; paymentInfo: string | null },
  ): Promise<void> {
    let info: { packageId?: string; credits?: number; packageName?: string } | null = null;
    try {
      info = payment.paymentInfo ? JSON.parse(payment.paymentInfo) : null;
    } catch {
      info = null;
    }
    if (!info?.packageId || !info.credits || info.credits <= 0) {
      return;
    }

    await this.credits.apply(tx, {
      tenantId: payment.tenantId,
      clientId: payment.clientId,
      type: 'PURCHASE',
      amount: info.credits,
      referenceType: 'payment',
      referenceId: payment.id,
      description: `Compra de paquete ${info.packageName ?? info.packageId}`,
    });
  }

  private verifySignature(rawBody?: Buffer, signature?: string): void {
    const secret = this.config.get<string | null>('payments.webhookSecret');

    if (!secret) {
      if (this.config.get<boolean>('isProduction')) {
        throw new UnauthorizedException('Webhook de pagos no configurado');
      }
      this.logger.warn('PAYPHONE_WEBHOOK_SECRET vacío: firma de webhook no verificada (solo desarrollo)');
      return;
    }

    if (!rawBody || !signature) {
      throw new UnauthorizedException('Firma de webhook ausente');
    }

    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const provided = signature.replace(/^sha256=/i, '').trim();
    const expectedBuffer = Buffer.from(expected, 'utf8');
    const providedBuffer = Buffer.from(provided, 'utf8');

    if (
      expectedBuffer.length !== providedBuffer.length ||
      !timingSafeEqual(expectedBuffer, providedBuffer)
    ) {
      throw new UnauthorizedException('Firma de webhook inválida');
    }
  }

  private intentResponse(payment: PaymentViewSource) {
    const providerConfigured = Boolean(this.config.get<string | null>('payments.providerBaseUrl'));
    return {
      payment: this.toPaymentView(payment),
      checkout: {
        provider: payment.provider,
        configured: providerConfigured,
        url: null as string | null,
        note: providerConfigured
          ? 'Abre el checkout del proveedor con el id de pago.'
          : 'Configura PAYPHONE_BASE_URL para habilitar el checkout real.',
      },
    };
  }

  private toPaymentView(
    payment: PaymentViewSource,
    appointment?: { id: string; startAt: Date; status: AppointmentStatus } | null,
  ) {
    return {
      id: payment.id,
      status: payment.status,
      provider: payment.provider,
      amount: money(payment.amount),
      currency: payment.currency,
      providerTransactionId: payment.providerTransactionId,
      createdAt: payment.createdAt,
      paidAt: payment.paidAt,
      refundedAt: payment.refundedAt,
      appointment: appointment
        ? { id: appointment.id, startAt: appointment.startAt, status: appointment.status }
        : null,
    };
  }
}

function mapWebhookStatus(status: PaymentWebhookDto['status']): PaymentStatus {
  switch (status) {
    case 'PAID':
    case 'APPROVED':
      return PaymentStatus.PAID;
    case 'FAILED':
      return PaymentStatus.FAILED;
    case 'REFUNDED':
      return PaymentStatus.REFUNDED;
    case 'CANCELLED':
      return PaymentStatus.CANCELLED;
  }
}
