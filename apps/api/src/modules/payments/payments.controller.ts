import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Tenant } from '../../common/decorators/tenant.decorator';
import type { AuthenticatedUser } from '../../common/types';
import { PaymentWebhookDto } from './dto/payments.dto';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('appointments/:id/intent')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Crear o reutilizar la intención de pago de una cita' })
  appointmentIntent(
    @Tenant('id') tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) appointmentId: string,
  ) {
    return this.payments.createAppointmentIntent(
      tenantId,
      user.clientId as string,
      appointmentId,
    );
  }

  @Post('credit-packages/:id/intent')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Intención de compra de un paquete de créditos' })
  packageIntent(
    @Tenant('id') tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) packageId: string,
  ) {
    return this.payments.createCreditPackageIntent(
      tenantId,
      user.clientId as string,
      packageId,
    );
  }

  @Get(':id')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Estado de un pago propio' })
  getPayment(
    @Tenant('id') tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) paymentId: string,
  ) {
    return this.payments.getPayment(tenantId, user.clientId as string, paymentId);
  }

  @Public()
  @Post('webhook/payphone')
  @HttpCode(200)
  @ApiHeader({
    name: 'x-signature',
    required: false,
    description: 'HMAC-SHA256 del cuerpo crudo. Obligatorio en producción.',
  })
  @ApiOperation({ summary: 'Webhook firmado del proveedor de pagos' })
  webhook(
    @Body() dto: PaymentWebhookDto,
    @Headers('x-signature') signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    return this.payments.handleWebhook(dto, request.rawBody, signature);
  }
}
