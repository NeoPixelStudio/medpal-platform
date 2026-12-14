import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActorType,
  CreditMovementType,
  Prisma,
  UserStatus,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { dec, money, round2 } from '../../common/money';
import { paged, resolvePagination } from '../../common/pagination';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { LedgerQueryDto, TransferDto } from './dto/credits.dto';

type Tx = Prisma.TransactionClient;

export interface MovementInput {
  tenantId: string;
  clientId: string;
  type: CreditMovementType;
  /** Positivo = ingreso; negativo = egreso. */
  amount: Prisma.Decimal | number | string;
  referenceType?: string;
  referenceId?: string;
  description?: string;
  actor?: { type: ActorType; id?: string };
}

@Injectable()
export class CreditsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  // ─────────────────────────── Consultas ───────────────────────────

  async getBalance(tenantId: string, clientId: string) {
    this.requireClient(clientId);
    const account = await this.prisma.creditAccount.findUnique({
      where: { clientId },
      select: { balance: true, updatedAt: true },
    });

    const movements = await this.prisma.creditLedger.count({
      where: { tenantId, clientId },
    });

    return {
      balance: money(account?.balance ?? 0),
      movements,
      updatedAt: account?.updatedAt ?? null,
    };
  }

  async listLedger(tenantId: string, clientId: string, query: LedgerQueryDto) {
    this.requireClient(clientId);
    const { page, pageSize, skip, take } = resolvePagination(query);
    const where: Prisma.CreditLedgerWhereInput = {
      tenantId,
      clientId,
      ...(query.type ? { type: query.type } : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.creditLedger.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          type: true,
          amount: true,
          balanceAfter: true,
          referenceType: true,
          referenceId: true,
          description: true,
          createdAt: true,
        },
      }),
      this.prisma.creditLedger.count({ where }),
    ]);

    return paged(
      rows.map((row) => ({
        id: row.id,
        type: row.type,
        amount: money(row.amount),
        balanceAfter: money(row.balanceAfter),
        referenceType: row.referenceType,
        referenceId: row.referenceId,
        description: row.description,
        createdAt: row.createdAt,
      })),
      total,
      page,
      pageSize,
    );
  }

  async listPackages(tenantId: string) {
    const packages = await this.prisma.creditPackage.findMany({
      where: { tenantId, active: true },
      orderBy: [{ sortOrder: 'asc' }, { credits: 'asc' }],
      select: {
        id: true,
        name: true,
        credits: true,
        price: true,
        saving: true,
        sortOrder: true,
      },
    });

    return {
      items: packages.map((item) => ({
        id: item.id,
        name: item.name,
        credits: item.credits,
        price: money(item.price),
        saving: item.saving ? money(item.saving) : null,
        unitPrice: item.credits > 0 ? money(dec(item.price).div(item.credits)) : null,
      })),
    };
  }

  // ─────────────────────────── Transferencias ───────────────────────────

  async transfer(
    tenantId: string,
    fromClientId: string,
    dto: TransferDto,
    idempotencyKey?: string,
  ) {
    this.requireClient(fromClientId);
    const amount = round2(dto.amount);
    if (amount.lessThanOrEqualTo(0)) {
      throw new BadRequestException('El monto debe ser mayor que cero');
    }

    const target = await this.findRecipient(tenantId, dto);
    if (target.id === fromClientId) {
      throw new BadRequestException('No puedes transferirte créditos a ti mismo');
    }

    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          fromClientId,
          destinationType: dto.destinationType,
          destination: dto.destination.trim().toLowerCase(),
          amount: amount.toFixed(2),
          note: dto.note ?? null,
        }),
      )
      .digest('hex');

    const result = await this.idempotency.run({
      tenantId,
      scope: 'credits.transfer',
      key: idempotencyKey,
      requestHash,
      execute: async () => {
        return this.prisma.$transaction(async (tx) => {
          // Bloqueo determinista para evitar interbloqueos entre transferencias cruzadas.
          for (const id of [fromClientId, target.id].sort()) {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${id})::bigint)`;
          }

          const source = await tx.creditAccount.findUnique({
            where: { clientId: fromClientId },
            select: { balance: true },
          });
          if (!source || dec(source.balance).lessThan(amount)) {
            throw new ConflictException('Saldo de créditos insuficiente');
          }

          const transferRow = await tx.creditTransfer.create({
            data: {
              tenantId,
              fromClientId,
              toClientId: target.id,
              amount,
              status: 'COMPLETED',
              idempotencyKey: idempotencyKey ?? randomUUID(),
            },
          });

          const note = dto.note ? ` · ${dto.note}` : '';
          const out = await this.apply(tx, {
            tenantId,
            clientId: fromClientId,
            type: CreditMovementType.TRANSFER_OUT,
            amount: amount.negated(),
            referenceType: 'credit_transfer',
            referenceId: transferRow.id,
            description: `Transferencia enviada${note}`,
            actor: { type: ActorType.USER },
          });

          const incoming = await this.apply(tx, {
            tenantId,
            clientId: target.id,
            type: CreditMovementType.TRANSFER_IN,
            amount,
            referenceType: 'credit_transfer',
            referenceId: transferRow.id,
            description: `Transferencia recibida${note}`,
            actor: { type: ActorType.USER },
          });

          return {
            transferId: transferRow.id,
            amount: money(amount),
            createdAt: transferRow.createdAt,
            fromBalance: money(out.balanceAfter),
            to: {
              clientId: target.id,
              nombre: `${target.nombres} ${target.apellidos}`.trim(),
              balance: money(incoming.balanceAfter),
            },
          };
        });
      },
    });

    return result.value;
  }

  // ─────────────────────────── Movimientos (interno) ───────────────────────────

  /**
   * Aplica un movimiento al ledger y actualiza el saldo de forma atómica.
   * Debe ejecutarse dentro de una transacción de Prisma.
   */
  async apply(
    tx: Tx,
    input: MovementInput,
  ): Promise<{ ledgerId: string; balanceAfter: Prisma.Decimal }> {
    const amount = round2(input.amount);
    if (amount.isZero()) {
      throw new BadRequestException('El movimiento no puede ser cero');
    }

    // Crea la cuenta si aún no existe (pacientes antiguos o importados).
    await tx.creditAccount.upsert({
      where: { clientId: input.clientId },
      create: { tenantId: input.tenantId, clientId: input.clientId, balance: 0 },
      update: {},
    });

    const amountSql = amount.toFixed(2);
    const rows = await tx.$queryRaw<Array<{ id: string; balance: string | Prisma.Decimal }>>`
      UPDATE credit_accounts
         SET balance = balance + ${amountSql}::numeric,
             "updatedAt" = NOW()
       WHERE "clientId" = ${input.clientId}::uuid
         AND balance + ${amountSql}::numeric >= 0
      RETURNING id, balance
    `;

    if (rows.length === 0) {
      throw new ConflictException('Saldo de créditos insuficiente');
    }

    const accountId = rows[0].id;
    const balanceAfter = dec(rows[0].balance);

    const ledger = await tx.creditLedger.create({
      data: {
        tenantId: input.tenantId,
        clientId: input.clientId,
        accountId,
        type: input.type,
        amount,
        balanceAfter,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        description: input.description,
        createdByActorType: input.actor?.type ?? ActorType.SYSTEM,
        createdByActorId: input.actor?.id,
      },
      select: { id: true },
    });

    return { ledgerId: ledger.id, balanceAfter };
  }

  requireClient(clientId?: string): asserts clientId is string {
    if (!clientId) {
      throw new ForbiddenException('Esta acción requiere un perfil de paciente');
    }
  }

  private async findRecipient(tenantId: string, dto: TransferDto) {
    const value = dto.destination.trim();
    const client =
      dto.destinationType === 'EMAIL'
        ? await this.prisma.client.findFirst({
            where: {
              tenantId,
              deletedAt: null,
              user: { email: value.toLowerCase(), status: UserStatus.ACTIVE },
            },
            select: { id: true, nombres: true, apellidos: true },
          })
        : await this.prisma.client.findFirst({
            where: { tenantId, deletedAt: null, cedulaIdentidad: value },
            select: { id: true, nombres: true, apellidos: true },
          });

    if (!client) {
      throw new NotFoundException('No se encontró un paciente con esos datos');
    }
    return client;
  }
}
