import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { Tenant } from '../../common/decorators/tenant.decorator';
import type { TenantContext } from '../../common/types';

@ApiTags('Meta')
@Controller()
export class MetaController {
  constructor(private readonly config: ConfigService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Información del servicio y del tenant resuelto' })
  meta(@Tenant() tenant: TenantContext) {
    const isProduction = this.config.get<boolean>('isProduction');
    const publicUrl = this.config.get<string>('publicUrl');
    return {
      service: 'medpal-api',
      version: '1.0.0',
      api: 'v1',
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
      docs: isProduction ? null : `${publicUrl}/api/v1/docs`,
      timestamp: new Date().toISOString(),
    };
  }
}
