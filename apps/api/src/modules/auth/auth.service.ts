import { createHash } from 'node:crypto';
import {
  BadRequestException,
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
import {
  createActivationGrant,
  hashActivationToken,
  isActivationExpired,
  type ActivationGrant,
} from './activation';
import { resolveActiveRole } from './auth-roles';
import type {
  ActivateAccountDto,
  ChangePasswordDto,
  LoginDto,
  RegisterDoctorDto,
  RegisterDto,
  RegisterInstitutionDto,
  ResendActivationDto,
} from './dto/auth.dto';

const BCRYPT_ROUNDS = 12;

const SESSION_USER_INCLUDE = {
  client: true,
  doctor: true,
  secretary: true,
  laboratoryTechnician: true,
  institution: true,
} as const;

const SESSION_USER_WITH_TENANT_INCLUDE = {
  ...SESSION_USER_INCLUDE,
  tenant: true,
} as const;

type SessionUser = Prisma.UserGetPayload<{ include: typeof SESSION_USER_INCLUDE }>;

const optionalText = (value?: string): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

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

export interface ProfessionalRegistrationResponse {
  user: ReturnType<AuthService['toUserSummary']>;
  activationRequired: true;
  activationExpiresAt: string;
  /** Solo se expone fuera de producción; en producción se envía por correo. */
  activationToken?: string;
}

export interface ResendActivationResponse {
  message: string;
  /** Solo se expone fuera de producción; en producción se envía por correo. */
  activationToken?: string;
}

export interface ActivationResponse {
  activated: true;
  user: ReturnType<AuthService['toUserSummary']>;
}

interface AccessPayload {
  sub: string;
  tid: string;
  roles: Role[];
  cid?: string;
  did?: string;
  sid?: string;
  lid?: string;
  iid?: string;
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
        include: SESSION_USER_INCLUDE,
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

  /**
   * Registro de un médico. La cuenta nace PENDING y sin sesión: se activa con
   * el código enviado al correo (en desarrollo se devuelve en la respuesta).
   * El rol y el perfil se fijan en el servidor; el DTO no acepta `role`.
   */
  async registerDoctor(
    dto: RegisterDoctorDto,
    tenantId: string,
  ): Promise<ProfessionalRegistrationResponse> {
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const email = dto.email.trim().toLowerCase();
    const grant = this.createActivationGrant();

    let user: SessionUser;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        const duplicate = await tx.user.findFirst({
          where: { tenantId, OR: [{ login: dto.login }, { email }] },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException('El login o el correo ya están registrados');
        }

        if (dto.cedulaIdentidad) {
          const duplicateCedula = await tx.doctor.findFirst({
            where: { tenantId, cedulaIdentidad: dto.cedulaIdentidad },
            select: { id: true },
          });
          if (duplicateCedula) {
            throw new ConflictException('La cédula ya está registrada');
          }
        }

        return tx.user.create({
          data: {
            tenantId,
            login: dto.login,
            email,
            passwordHash,
            roles: [Role.ROLE_MED],
            status: UserStatus.PENDING,
            activationTokenHash: grant.tokenHash,
            activationExpiresAt: grant.expiresAt,
            doctor: {
              create: {
                tenantId,
                nombres: dto.nombres.trim(),
                apellidos: dto.apellidos.trim(),
                cedulaIdentidad: optionalText(dto.cedulaIdentidad),
                numeroTelefono: optionalText(dto.telefono),
                msp: optionalText(dto.msp),
                codigoSenescyt: optionalText(dto.codigoSenescyt),
                medVisible: false,
                medActivo: true,
              },
            },
          },
          include: SESSION_USER_INCLUDE,
        });
      });
    } catch (error) {
      throw this.toConflict(error);
    }

    return this.pendingRegistrationResponse(user, grant);
  }

  /**
   * Registro de una institución de salud. La cuenta nace PENDING y sin sesión;
   * el rol ROLE_INS y el perfil Institution se fijan en el servidor.
   */
  async registerInstitution(
    dto: RegisterInstitutionDto,
    tenantId: string,
  ): Promise<ProfessionalRegistrationResponse> {
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const email = dto.email.trim().toLowerCase();
    const ruc = optionalText(dto.ruc);
    const grant = this.createActivationGrant();

    let user: SessionUser;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        const duplicate = await tx.user.findFirst({
          where: { tenantId, OR: [{ login: dto.login }, { email }] },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException('El login o el correo ya están registrados');
        }

        if (ruc) {
          const duplicateRuc = await tx.institution.findFirst({
            where: { tenantId, ruc },
            select: { id: true },
          });
          if (duplicateRuc) {
            throw new ConflictException('El RUC ya está registrado');
          }
        }

        return tx.user.create({
          data: {
            tenantId,
            login: dto.login,
            email,
            passwordHash,
            roles: [Role.ROLE_INS],
            status: UserStatus.PENDING,
            activationTokenHash: grant.tokenHash,
            activationExpiresAt: grant.expiresAt,
            institution: {
              create: {
                tenantId,
                nombre: dto.nombre.trim(),
                razonSocial: optionalText(dto.razonSocial),
                ruc,
                telefono: optionalText(dto.telefono),
                direccion: optionalText(dto.direccion),
                ciudad: optionalText(dto.ciudad),
              },
            },
          },
          include: SESSION_USER_INCLUDE,
        });
      });
    } catch (error) {
      throw this.toConflict(error);
    }

    return this.pendingRegistrationResponse(user, grant);
  }

  /**
   * Activa una cuenta PENDING con el código de un solo uso. La actualización
   * exige que el hash siga siendo el vigente, esté pendiente y no haya vencido,
   * para que dos activaciones simultáneas no se pisen.
   */
  async activate(dto: ActivateAccountDto, tenantId: string): Promise<ActivationResponse> {
    const tokenHash = hashActivationToken(dto.token.trim());
    const now = new Date();

    const user = await this.prisma.user.findFirst({
      where: { tenantId, activationTokenHash: tokenHash, deletedAt: null },
      select: { id: true, status: true, emailVerifiedAt: true, activationExpiresAt: true },
    });

    if (
      !user ||
      user.status !== UserStatus.PENDING ||
      isActivationExpired(user.activationExpiresAt, now)
    ) {
      throw new BadRequestException('El código de activación no es válido o expiró');
    }

    const updated = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        tenantId,
        activationTokenHash: tokenHash,
        status: UserStatus.PENDING,
        deletedAt: null,
        activationExpiresAt: { gt: now },
      },
      data: {
        status: UserStatus.ACTIVE,
        emailVerifiedAt: user.emailVerifiedAt ?? now,
        activationTokenHash: null,
        activationExpiresAt: null,
      },
    });
    if (updated.count !== 1) {
      throw new BadRequestException('El código de activación no es válido o expiró');
    }

    const activated = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: SESSION_USER_INCLUDE,
    });
    return { activated: true, user: this.toUserSummary(activated) };
  }

  /**
   * Reenvía el código de activación. Siempre responde igual exista o no la
   * cuenta, para no permitir enumerar usuarios. Al generar un código nuevo, el
   * anterior deja de servir.
   */
  async resendActivation(
    dto: ResendActivationDto,
    tenantId: string,
  ): Promise<ResendActivationResponse> {
    const identifier = dto.identifier.trim();
    const message =
      'Si la cuenta existe y está pendiente de activación, enviaremos un nuevo código al correo registrado.';

    const user = await this.prisma.user.findFirst({
      where: {
        tenantId,
        deletedAt: null,
        status: UserStatus.PENDING,
        OR: [{ login: identifier }, { email: identifier.toLowerCase() }],
      },
      select: { id: true },
    });
    if (!user) {
      return { message };
    }

    const grant = this.createActivationGrant();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        activationTokenHash: grant.tokenHash,
        activationExpiresAt: grant.expiresAt,
      },
    });

    return {
      message,
      ...(this.exposeActivationToken() ? { activationToken: grant.token } : {}),
    };
  }

  async login(dto: LoginDto, tenantId: string, meta: RequestMeta): Promise<AuthResponse> {
    const identifier = dto.identifier.trim();
    const user = await this.prisma.user.findFirst({
      where: {
        tenantId,
        deletedAt: null,
        OR: [{ login: identifier }, { email: identifier.toLowerCase() }],
      },
      include: SESSION_USER_INCLUDE,
    });

    if (!user) {
      // Mantener un mensaje genérico evita enumerar cuentas.
      throw new UnauthorizedException('Credenciales incorrectas');
    }

    const passwordOk = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordOk) {
      throw new UnauthorizedException('Credenciales incorrectas');
    }

    if (user.status === UserStatus.PENDING) {
      throw new ForbiddenException(
        'La cuenta está pendiente de activación. Revisa tu correo o solicita un nuevo código de activación.',
      );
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
      include: { user: { include: SESSION_USER_INCLUDE } },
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

  /**
   * Perfil del usuario autenticado. Con `?role=` resuelve el rol activo que
   * pidió el panel (equivalente a `currentUser?role=` legacy): un rol no
   * asignado responde 403 y un rol inexistente 400.
   */
  async me(userId: string, requestedRole?: string | string[]) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: SESSION_USER_WITH_TENANT_INCLUDE,
    });
    if (!user) {
      throw new UnauthorizedException('Sesión no válida');
    }

    if (Array.isArray(requestedRole)) {
      throw new BadRequestException('El rol solicitado no es válido');
    }

    const resolution = resolveActiveRole(user.roles, requestedRole);
    if (!resolution.ok) {
      if (resolution.reason === 'unknown-role') {
        throw new BadRequestException('El rol solicitado no es válido');
      }
      throw new ForbiddenException('El usuario no tiene el rol solicitado');
    }

    return {
      ...this.toUserSummary(user),
      activeRole: resolution.role,
      legacyRoleCode: resolution.legacyRoleCode,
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
            medActivo: user.doctor.medActivo,
          }
        : null,
      secretary: user.secretary
        ? {
            id: user.secretary.id,
            nombres: user.secretary.nombres,
            apellidos: user.secretary.apellidos,
            telefono: user.secretary.telefono,
          }
        : null,
      laboratoryTechnician: user.laboratoryTechnician
        ? {
            id: user.laboratoryTechnician.id,
            nombres: user.laboratoryTechnician.nombres,
            apellidos: user.laboratoryTechnician.apellidos,
            telefono: user.laboratoryTechnician.telefono,
          }
        : null,
      institution: user.institution
        ? {
            id: user.institution.id,
            nombre: user.institution.nombre,
            razonSocial: user.institution.razonSocial,
            ruc: user.institution.ruc,
            telefono: user.institution.telefono,
            direccion: user.institution.direccion,
            ciudad: user.institution.ciudad,
          }
        : null,
    };
  }

  private pendingRegistrationResponse(
    user: SessionUser,
    grant: ActivationGrant,
  ): ProfessionalRegistrationResponse {
    return {
      user: this.toUserSummary(user),
      activationRequired: true,
      activationExpiresAt: grant.expiresAt.toISOString(),
      ...(this.exposeActivationToken() ? { activationToken: grant.token } : {}),
    };
  }

  private createActivationGrant(): ActivationGrant {
    const ttl = this.parseTtl(this.config.getOrThrow<string>('auth.activationTtl'));
    return createActivationGrant(new Date(), ttl);
  }

  /** En producción el código de activación nunca viaja en la respuesta. */
  private exposeActivationToken(): boolean {
    return !this.config.get<boolean>('isProduction');
  }

  private toConflict(error: unknown): Error {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = Array.isArray(error.meta?.target)
        ? (error.meta?.target as string[]).join(',')
        : String(error.meta?.target ?? '');
      if (target.includes('cedula')) {
        return new ConflictException('La cédula ya está registrada');
      }
      if (target.includes('ruc')) {
        return new ConflictException('El RUC ya está registrado');
      }
      if (target.includes('email')) {
        return new ConflictException('El correo ya está registrado');
      }
      if (target.includes('login')) {
        return new ConflictException('El login ya está registrado');
      }
      return new ConflictException('Ya existe una cuenta con esos datos');
    }
    return error instanceof Error ? error : new Error(String(error));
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
      sid: user.secretary?.id,
      lid: user.laboratoryTechnician?.id,
      iid: user.institution?.id,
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
