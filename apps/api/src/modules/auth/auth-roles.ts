import { Role } from '@prisma/client';

/**
 * Códigos `r` del backend legacy (`GET /api/auth/currentUser`).
 * El equivalente v1 es `GET /auth/me`, que devuelve `activeRole` y
 * `legacyRoleCode` para que el adaptador del panel no tenga que duplicar la tabla.
 *
 * `ROLE_SUPPORT` ocupa el 5 (adminSecretario legacy) hasta que exista un rol
 * dedicado para ese perfil; `ROLE_ADMIN` es el 6 (admin de plataforma).
 */
export const LEGACY_ROLE_CODES: Record<Role, number> = {
  [Role.ROLE_MED]: 1,
  [Role.ROLE_SEC]: 2,
  [Role.ROLE_LAB]: 3,
  [Role.ROLE_CLI]: 4,
  [Role.ROLE_SUPPORT]: 5,
  [Role.ROLE_ADMIN]: 6,
  [Role.ROLE_INS]: 7,
};

/**
 * Orden para elegir el rol activo cuando el cliente no envía `?role=`.
 * Los roles operativos van antes que el de paciente.
 */
export const ACTIVE_ROLE_PRIORITY: readonly Role[] = [
  Role.ROLE_ADMIN,
  Role.ROLE_SUPPORT,
  Role.ROLE_MED,
  Role.ROLE_SEC,
  Role.ROLE_LAB,
  Role.ROLE_INS,
  Role.ROLE_CLI,
];

export function isKnownRole(value: string): value is Role {
  return (Object.values(Role) as string[]).includes(value);
}

export function legacyRoleCode(role: Role): number {
  return LEGACY_ROLE_CODES[role];
}

export type ActiveRoleResolution =
  | { ok: true; role: Role; legacyRoleCode: number }
  | { ok: false; reason: 'unknown-role' | 'role-not-assigned' };

/** Resuelve el rol activo de la sesión: el pedido o el de mayor prioridad. */
export function resolveActiveRole(
  roles: readonly Role[],
  requested?: string | null,
): ActiveRoleResolution {
  if (requested !== undefined && requested !== null && requested.trim() !== '') {
    const candidate = requested.trim();
    if (!isKnownRole(candidate)) {
      return { ok: false, reason: 'unknown-role' };
    }
    if (!roles.includes(candidate)) {
      return { ok: false, reason: 'role-not-assigned' };
    }
    return { ok: true, role: candidate, legacyRoleCode: legacyRoleCode(candidate) };
  }

  const role = ACTIVE_ROLE_PRIORITY.find((candidate) => roles.includes(candidate)) ?? roles[0];
  if (!role) {
    return { ok: false, reason: 'role-not-assigned' };
  }
  return { ok: true, role, legacyRoleCode: legacyRoleCode(role) };
}
