import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Role } from '@prisma/client';
import { legacyRoleCode, resolveActiveRole } from './auth-roles';
import { createActivationGrant, hashActivationToken, isActivationExpired } from './activation';

describe('auth-roles', () => {
  it('mapea los códigos legacy de los 7 roles', () => {
    assert.deepEqual(
      Object.fromEntries(Object.values(Role).map((role) => [role, legacyRoleCode(role)])),
      {
        ROLE_MED: 1,
        ROLE_SEC: 2,
        ROLE_LAB: 3,
        ROLE_CLI: 4,
        ROLE_SUPPORT: 5,
        ROLE_ADMIN: 6,
        ROLE_INS: 7,
      },
    );
  });

  it('usa el rol pedido si el usuario lo tiene', () => {
    const result = resolveActiveRole([Role.ROLE_MED, Role.ROLE_INS], 'ROLE_INS');
    assert.deepEqual(result, { ok: true, role: Role.ROLE_INS, legacyRoleCode: 7 });
  });

  it('rechaza un rol pedido que el usuario no tiene', () => {
    const result = resolveActiveRole([Role.ROLE_MED], 'ROLE_ADMIN');
    assert.deepEqual(result, { ok: false, reason: 'role-not-assigned' });
  });

  it('rechaza un rol inexistente', () => {
    const result = resolveActiveRole([Role.ROLE_MED], 'ROLE_ROOT');
    assert.deepEqual(result, { ok: false, reason: 'unknown-role' });
  });

  it('sin rol pedido elige por prioridad operativa', () => {
    assert.deepEqual(resolveActiveRole([Role.ROLE_CLI, Role.ROLE_MED]), {
      ok: true,
      role: Role.ROLE_MED,
      legacyRoleCode: 1,
    });
    assert.deepEqual(resolveActiveRole([Role.ROLE_CLI]), {
      ok: true,
      role: Role.ROLE_CLI,
      legacyRoleCode: 4,
    });
  });

  it('falla si la lista de roles está vacía', () => {
    assert.deepEqual(resolveActiveRole([]), { ok: false, reason: 'role-not-assigned' });
  });
});

describe('activation', () => {
  const now = new Date('2026-12-23T12:00:00.000Z');

  it('genera un código aleatorio y guarda solo su hash', () => {
    const grant = createActivationGrant(now, 3600, () => 'token-de-prueba');
    assert.equal(grant.token, 'token-de-prueba');
    assert.equal(grant.tokenHash, hashActivationToken('token-de-prueba'));
    assert.notEqual(grant.tokenHash, grant.token);
    assert.equal(grant.tokenHash.length, 64);
    assert.equal(grant.expiresAt.toISOString(), '2026-12-23T13:00:00.000Z');
  });

  it('genera códigos distintos por defecto', () => {
    const first = createActivationGrant(now, 60);
    const second = createActivationGrant(now, 60);
    assert.notEqual(first.token, second.token);
    assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  });

  it('detecta códigos vencidos o sin expiración', () => {
    assert.equal(isActivationExpired(new Date('2026-12-23T11:59:59.000Z'), now), true);
    assert.equal(isActivationExpired(new Date('2026-12-23T12:00:00.000Z'), now), true);
    assert.equal(isActivationExpired(new Date('2026-12-23T12:00:01.000Z'), now), false);
    assert.equal(isActivationExpired(null, now), true);
  });
});
