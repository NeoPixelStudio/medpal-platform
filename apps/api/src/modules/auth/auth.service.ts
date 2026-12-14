import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, Role, UserStatus } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import type { ChangePasswordDto, LoginDto, RegisterDto } from './dto/auth.dto';

const BCRYPT_ROUNDS = 12;

type SessionUser = Prisma.UserGetPayload<{
  include: { client: true; doctor: true };
}>;

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface AuthResponse extends IssuedTokens {
  user: ReturnType<AuthService['toUserSummary']>;
}

interface AccessPayload {
  sub: string;
  tid: string;
  roles: Role[];
  cid?: string;
  did?: string;
  typ: 'access';
}

interface RefreshPayload {
  sub: string;
  tid: string;
  typ: 'refresh';
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto, tenantId: string, meta: RequestMeta): Promise<AuthResponse> {
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.$transaction(async (tx) => {
      const duplicate = await tx.user.findFirst({
        where: {
          tenantId,
          OR: [{ login: dto.login }, { email }],
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException('El login o el correo ya están registrados');
      }

      const created = await tx.user.create({
        data: {
          tenantId,
          login: dto.login,
          email,
          passwordHash,
          roles: [Role.ROLE_CLI],
          status: UserStatus.ACTIVE,
          client: {
            create: {
              tenantId,
              nombres: dto.nombres.trim(),
              apellidos: dto.apellidos.trim(),
              cedulaIdentidad: dto.cedulaIdentidad,
              telefono: dto.telefono,
              celular: dto.celular,
            },
          },
        },
        include: { client: true, doctor: true },
      });

      if (!created.client) {
        throw new ConflictException('No se pudo crear el perfil de paciente');
      }

      await tx.creditAccount.create({
        data: { tenantId, clientId: created.client.id },
      });

      return created;
    });

    const tokens = await this.issueTokens(user, meta);
    return { ...tokens, user: this.toUserSummary(user) };
  }

  async login(dto: LoginDto, tenantId: string, meta: RequestMeta): Promise<AuthResponse> {
    const identifier = dto.identifier.trim();
    const user = await this.prisma.user.findFirst({
      where: {
        tenantId,
        deletedAt: null,
        OR: [{ login: identifier }, { email: identifier.toLowerCase() }],
      },
      include: { client: true, doctor: true },
    });

    if (!user) {
      // Mantener un mensaje genérico evita enumerar cuentas.
      throw new UnauthorizedException('Credenciales incorrectas');
    }

    const passwordOk = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordOk) {
      throw new UnauthorizedException('Credenciales incorrectas');
    }

    if (user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException('La cuenta no está activa. Contacta a soporte.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens = await this.issueTokens(user, meta);
    return { ...tokens, user: this.toUserSummary(user) };
  }

  async refresh(refreshToken: string, meta: RequestMeta): Promise<AuthResponse> {
    let payload: RefreshPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('jwt.refreshSecret'),
      });
    } catch {
      throw new UnauthorizedException('Refresh token inválido o expirado');
    }

    if (payload.typ !== 'refresh') {
      throw new UnauthorizedException('Refresh token inválido');
    }

    const tokenHash = this.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { include: { client: true, doctor: true } } },
    });

    if (!stored) {
      throw new UnauthorizedException('Sesión no encontrada');
    }

    if (stored.revokedAt) {
      // Reutilización de un token ya rotado: se revocan todas las sesiones.
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Sesión revocada. Inicia sesión de nuevo.');
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('La sesión expiró. Inicia sesión de nuevo.');
    }

    if (stored.user.status !== UserStatus.ACTIVE || stored.user.deletedAt) {
      throw new ForbiddenException('La cuenta no está activa');
    }

    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    const tokens = await this.issueTokens(stored.user, meta);
    return { ...tokens, user: this.toUserSummary(stored.user) };
  }

  async logout(refreshToken: string, userId: string): Promise<void> {
    const tokenHash = this.hashToken(refreshToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, passwordHash: true },
    });
    if (!user) {
      throw new UnauthorizedException('Sesión no válida');
    }

    const matches = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!matches) {
      throw new UnauthorizedException('La contraseña actual no es correcta');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  async me(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { client: true, doctor: true, tenant: true },
    });
    if (!user) {
      throw new UnauthorizedException('Sesión no válida');
    }
    return {
      ...this.toUserSummary(user),
      tenant: {
        id: user.tenant.id,
        slug: user.tenant.slug,
        name: user.tenant.name,
        timezone: user.tenant.timezone,
        currency: user.tenant.currency,
      },
    };
  }

  toUserSummary(user: SessionUser) {
    return {
      id: user.id,
      login: user.login,
      email: user.email,
      roles: user.roles,
      status: user.status,
      client: user.client
        ? {
            id: user.client.id,
            nombres: user.client.nombres,
            apellidos: user.client.apellidos,
            perfilValido: user.client.perfilValido,
            primerLogin: user.client.primerLogin,
          }
        : null,
      doctor: user.doctor
        ? {
            id: user.doctor.id,
            nombres: user.doctor.nombres,
            apellidos: user.doctor.apellidos,
            medVisible: user.doctor.medVisible,
          }
        : null,
    };
  }

  private async issueTokens(user: SessionUser, meta: RequestMeta): Promise<IssuedTokens> {
    const accessSecret = this.config.getOrThrow<string>('jwt.accessSecret');
    const refreshSecret = this.config.getOrThrow<string>('jwt.refreshSecret');
    const accessTtlSeconds = this.parseTtl(this.config.getOrThrow<string>('jwt.accessTtl'));
    const refreshTtlSeconds = this.parseTtl(this.config.getOrThrow<string>('jwt.refreshTtl'));

    const accessPayload: AccessPayload = {
      sub: user.id,
      tid: user.tenantId,
      roles: user.roles,
      cid: user.client?.id,
      did: user.doctor?.id,
      typ: 'access',
    };

    const accessToken = await this.jwt.signAsync(accessPayload, {
      secret: accessSecret,
      expiresIn: accessTtlSeconds,
    });

    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, tid: user.tenantId, typ: 'refresh' } satisfies RefreshPayload,
      {
        secret: refreshSecret,
        expiresIn: refreshTtlSeconds,
      },
    );

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(refreshToken),
        expiresAt: new Date(Date.now() + refreshTtlSeconds * 1000),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
    });

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: accessTtlSeconds,
    };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** "15m" | "30d" | "3600" → segundos. */
  private parseTtl(value: string): number {
    const match = /^(\d+)\s*([smhdw])?$/i.exec(value.trim());
    if (!match) {
      throw new Error(`TTL de token no válido: ${value}`);
    }
    const amount = Number(match[1]);
    const unit = (match[2] ?? 's').toLowerCase();
    const factor: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
    return amount * factor[unit];
  }
}
