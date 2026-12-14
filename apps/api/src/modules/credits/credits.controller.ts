import { Body, Controller, Get, Headers, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Tenant } from '../../common/decorators/tenant.decorator';
import type { AuthenticatedUser } from '../../common/types';
import { CreditsService } from './credits.service';
import { LedgerQueryDto, TransferDto } from './dto/credits.dto';

@ApiTags('Credits')
@Controller('credits')
export class CreditsController {
  constructor(private readonly credits: CreditsService) {}

  @Public()
  @Get('packages')
  @ApiOperation({ summary: 'Paquetes de créditos disponibles' })
  listPackages(@Tenant('id') tenantId: string) {
    return this.credits.listPackages(tenantId);
  }

  @Get('balance')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Saldo de créditos del paciente autenticado' })
  getBalance(
    @Tenant('id') tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.credits.getBalance(tenantId, user.clientId as string);
  }

  @Get('ledger')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Movimientos de créditos del paciente autenticado' })
  listLedger(
    @Tenant('id') tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LedgerQueryDto,
  ) {
    return this.credits.listLedger(tenantId, user.clientId as string, query);
  }

  @Post('transfers')
  @HttpCode(201)
  @ApiBearerAuth('bearer')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Evita duplicar la transferencia si se reintenta',
  })
  @ApiOperation({ summary: 'Transferir créditos a otro paciente' })
  transfer(
    @Tenant('id') tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TransferDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.credits.transfer(tenantId, user.clientId as string, dto, idempotencyKey);
  }
}
