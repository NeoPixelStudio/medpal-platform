import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { UserStatus, type Role } from '@prisma/client';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/types';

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

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('jwt.accessSecret'),
      algorithms: ['HS256'],
    });
  }

  async validate(payload: AccessPayload): Promise<AuthenticatedUser> {
    if (payload.typ !== 'access') {
      throw new UnauthorizedException('Token no válido');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, tenantId: payload.tid, deletedAt: null },
      select: {
        id: true,
        tenantId: true,
        roles: true,
        status: true,
        client: { select: { id: true } },
        doctor: { select: { id: true } },
        secretary: { select: { id: true } },
        laboratoryTechnician: { select: { id: true } },
        institution: { select: { id: true } },
      },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('La cuenta no está disponible');
    }

    return {
      userId: user.id,
      tenantId: user.tenantId,
      roles: user.roles,
      clientId: user.client?.id,
      doctorId: user.doctor?.id,
      secretaryId: user.secretary?.id,
      laboratoryTechnicianId: user.laboratoryTechnician?.id,
      institutionId: user.institution?.id,
    };
  }
}
