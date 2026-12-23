import type { Role } from '@prisma/client';

/** Tenant resuelto para la petición en curso. */
export interface TenantContext {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
}

/** Identidad autenticada que viaja en el request (`req.user`). */
export interface AuthenticatedUser {
  userId: string;
  tenantId: string;
  roles: Role[];
  clientId?: string;
  doctorId?: string;
  secretaryId?: string;
  laboratoryTechnicianId?: string;
  institutionId?: string;
  sessionId?: string;
}

/** Request de Express con los datos que añade la plataforma. */
export interface RequestContext {
  tenant?: TenantContext;
  user?: AuthenticatedUser;
  requestId?: string;
}
