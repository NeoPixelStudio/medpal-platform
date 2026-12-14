import { BadRequestException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { TenantContext } from '../../common/types';
import { TenantsService } from '../../modules/tenants/tenants.service';

/**
 * Resuelve el tenant de cada petición (header `x-tenant-id`, por id o por slug)
 * y lo deja en `req.tenant`. Si no llega header, usa el tenant por defecto.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly tenants: TenantsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { tenant?: TenantContext }>();
    const header = request.headers['x-tenant-id'];
    const hint = Array.isArray(header) ? header[0] : header;

    try {
      request.tenant = await this.tenants.resolve(hint);
    } catch {
      throw new BadRequestException('Tenant no válido o inactivo');
    }
    return true;
  }
}
