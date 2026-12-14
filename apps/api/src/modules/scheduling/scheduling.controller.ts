import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Tenant } from '../../common/decorators/tenant.decorator';
import type { AuthenticatedUser, TenantContext } from '../../common/types';
import {
  AvailabilityQueryDto,
  CancelDto,
  CreateAppointmentDto,
  MyAppointmentsQueryDto,
  RescheduleDto,
} from './dto/scheduling.dto';
import { SchedulingService } from './scheduling.service';

@ApiTags('Scheduling')
@Controller('appointments')
export class SchedulingController {
  constructor(private readonly scheduling: SchedulingService) {}

  @Public()
  @Get('availability/:officeId')
  @ApiOperation({ summary: 'Disponibilidad de una oficina por rango de fechas (local al tenant)' })
  getAvailability(
    @Tenant() tenant: TenantContext,
    @Param('officeId', new ParseUUIDPipe({ version: '4' })) officeId: string,
    @Query() query: AvailabilityQueryDto,
  ) {
    return this.scheduling.getAvailability(tenant, officeId, query);
  }

  @Post()
  @HttpCode(201)
  @ApiBearerAuth('bearer')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Evita duplicar la cita si el cliente reintenta',
  })
  @ApiOperation({ summary: 'Reservar una cita (bloqueo transaccional de la franja)' })
  create(
    @Tenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAppointmentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.scheduling.create(tenant, user, dto, idempotencyKey);
  }

  @Get()
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Mis citas' })
  listMine(
    @Tenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MyAppointmentsQueryDto,
  ) {
    return this.scheduling.listMine(tenant, user, query);
  }

  @Get(':id')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Detalle de una cita' })
  getOne(
    @Tenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.scheduling.getOne(tenant, user, id);
  }

  @Post(':id/cancel')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Cancelar una cita y devolver créditos' })
  cancel(
    @Tenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CancelDto,
  ) {
    return this.scheduling.cancel(tenant, user, id, dto);
  }

  @Post(':id/reschedule')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Reagendar una cita respetando el límite del tenant' })
  reschedule(
    @Tenant() tenant: TenantContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: RescheduleDto,
  ) {
    return this.scheduling.reschedule(tenant, user, id, dto);
  }
}
