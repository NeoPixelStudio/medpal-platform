import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { TenantContext } from '../types';

/**
 * Inyecta el tenant resuelto para la petición.
 * Uso: `@Tenant() tenant: TenantContext` / `@Tenant('id') tenantId: string`.
 */
export const Tenant = createParamDecorator(
  (property: keyof TenantContext | undefined, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<{ tenant?: TenantContext }>();
    const tenant = request.tenant;
    if (!tenant) return undefined;
    return property ? tenant[property] : tenant;
  },
);
