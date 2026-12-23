import { Body, Controller, Get, HttpCode, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Tenant } from '../../common/decorators/tenant.decorator';
import type { AuthenticatedUser, TenantContext } from '../../common/types';
import { AuthService } from './auth.service';
import {
  ActivateAccountDto,
  ChangePasswordDto,
  LoginDto,
  RefreshTokenDto,
  RegisterDoctorDto,
  RegisterDto,
  RegisterInstitutionDto,
  ResendActivationDto,
} from './dto/auth.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Registro de paciente y creación de su cuenta de créditos' })
  register(@Body() dto: RegisterDto, @Tenant() tenant: TenantContext, @Req() req: Request) {
    return this.auth.register(dto, tenant.id, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Post('register/doctor')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Registro de médico: crea la cuenta pendiente de activación y su perfil profesional',
  })
  registerDoctor(@Body() dto: RegisterDoctorDto, @Tenant() tenant: TenantContext) {
    return this.auth.registerDoctor(dto, tenant.id);
  }

  @Public()
  @Post('register/institution')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Registro de institución: crea la cuenta pendiente de activación y su perfil',
  })
  registerInstitution(@Body() dto: RegisterInstitutionDto, @Tenant() tenant: TenantContext) {
    return this.auth.registerInstitution(dto, tenant.id);
  }

  @Public()
  @Post('activate')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Activa una cuenta profesional pendiente con el código de activación' })
  activate(@Body() dto: ActivateAccountDto, @Tenant() tenant: TenantContext) {
    return this.auth.activate(dto, tenant.id);
  }

  @Public()
  @Post('activate/resend')
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Reenvía el código de activación (invalida el anterior; responde igual exista o no)',
  })
  resendActivation(@Body() dto: ResendActivationDto, @Tenant() tenant: TenantContext) {
    return this.auth.resendActivation(dto, tenant.id);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Inicio de sesión con login o correo' })
  login(@Body() dto: LoginDto, @Tenant() tenant: TenantContext, @Req() req: Request) {
    return this.auth.login(dto, tenant.id, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Renovación de sesión con rotación de refresh token' })
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.auth.refresh(dto.refreshToken, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('logout')
  @HttpCode(204)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Cierre de sesión (revoca el refresh token)' })
  async logout(
    @Body() dto: RefreshTokenDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.auth.logout(dto.refreshToken, user.userId);
  }

  @Get('me')
  @ApiBearerAuth('bearer')
  @ApiQuery({
    name: 'role',
    required: false,
    description:
      'Rol activo solicitado (ROLE_MED, ROLE_SEC, ROLE_LAB, ROLE_INS, ROLE_CLI, ...). Si no se envía, se elige por prioridad.',
  })
  @ApiOperation({ summary: 'Perfil del usuario autenticado, con rol activo y código legacy' })
  me(@CurrentUser() user: AuthenticatedUser, @Query('role') role?: string | string[]) {
    return this.auth.me(user.userId, role);
  }

  @Patch('password')
  @HttpCode(204)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Cambio de contraseña (revoca las demás sesiones)' })
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.auth.changePassword(user.userId, dto);
  }
}
