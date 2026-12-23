import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Role, UserStatus } from '@prisma/client';
import {
  ImportInputError,
  detectExportDuplicates,
  mapLegacyUser,
  maskIdentifier,
  normalizeCredits,
  normalizePasswordHash,
  normalizeText,
  parseLegacyExport,
  parseRoles,
  resolveStatus,
} from './legacy-users';

const TENANT = '00000000-0000-0000-0000-000000000001';
// Hash bcrypt sintáctico: no corresponde a ninguna contraseña real.
const HASH = `$2a$12$${'a'.repeat(22)}${'B'.repeat(31)}`;

const baseRecord = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: '00000000-0000-0000-0000-00000000aa01',
  login: 'paciente.legacy',
  email: 'Paciente@Example.com',
  passwordHash: HASH,
  roles: 'ROLE_CLI',
  cliente: {
    id: '00000000-0000-0000-0000-00000000bb01',
    nombres: 'Ana',
    apellidos: 'Pérez',
    cedula: '1710034065',
    totalCreditos: 8,
  },
  ...overrides,
});

describe('parseLegacyExport', () => {
  it('acepta un objeto con users', () => {
    const parsed = parseLegacyExport({ source: 'legacy', users: [baseRecord()] });
    assert.equal(parsed.users.length, 1);
    assert.equal(parsed.source, 'legacy');
  });

  it('acepta un arreglo directo', () => {
    const parsed = parseLegacyExport([baseRecord()]);
    assert.equal(parsed.users.length, 1);
    assert.equal(parsed.tenant, null);
  });

  it('rechaza un export vacío o con forma incorrecta', () => {
    assert.throws(() => parseLegacyExport({ users: [] }), ImportInputError);
    assert.throws(() => parseLegacyExport({ users: 'nada' }), ImportInputError);
    assert.throws(() => parseLegacyExport(null), ImportInputError);
  });
});

describe('parseRoles', () => {
  it('normaliza CSV y arreglos', () => {
    assert.deepEqual(parseRoles('ROLE_CLI, role_med').roles, [Role.ROLE_CLI, Role.ROLE_MED]);
    assert.deepEqual(parseRoles(['ROLE_ADMIN']).roles, [Role.ROLE_ADMIN]);
    assert.deepEqual(parseRoles('ROLE_SEC,ROLE_LAB,ROLE_INS').roles, [
      Role.ROLE_SEC,
      Role.ROLE_LAB,
      Role.ROLE_INS,
    ]);
  });

  it('reporta roles desconocidos en vez de adivinar', () => {
    const result = parseRoles('ROLE_CLI,ROLE_SUPER');
    assert.deepEqual(result.roles, [Role.ROLE_CLI]);
    assert.deepEqual(result.unknown, ['ROLE_SUPER']);
  });
});

describe('resolveStatus', () => {
  it('usa el estado explícito válido', () => {
    assert.equal(resolveStatus({ status: 'SUSPENDED' }), UserStatus.SUSPENDED);
  });

  it('ignora un estado explícito inválido y usa las banderas', () => {
    assert.equal(resolveStatus({ status: 'raro', cuenta_activa: false }), UserStatus.PENDING);
    assert.equal(resolveStatus({ status: 'raro' }), UserStatus.ACTIVE);
  });

  it('marca DELETED si hay fecha de eliminación', () => {
    assert.equal(resolveStatus({ deletedAt: '2025-01-01T00:00:00.000Z' }), UserStatus.DELETED);
  });
});

describe('normalizePasswordHash', () => {
  it('acepta bcrypt y quita el prefijo de Spring', () => {
    assert.equal(normalizePasswordHash(HASH), HASH);
    assert.equal(normalizePasswordHash(`{bcrypt}${HASH}`), HASH);
  });

  it('rechaza texto plano y hashes incompletos', () => {
    assert.equal(normalizePasswordHash('Medpal2026!'), null);
    assert.equal(normalizePasswordHash('$2a$12$corto'), null);
    assert.equal(normalizePasswordHash(undefined), null);
  });
});

describe('normalizeCredits', () => {
  it('acepta enteros, decimales y coma decimal', () => {
    assert.deepEqual(normalizeCredits(8), { ok: true, value: 8 });
    assert.deepEqual(normalizeCredits('10,50'), { ok: true, value: 10.5 });
    assert.deepEqual(normalizeCredits(undefined), { ok: true, value: 0 });
  });

  it('rechaza negativos y más de dos decimales', () => {
    assert.deepEqual(normalizeCredits(-1), { ok: false });
    assert.deepEqual(normalizeCredits(1.234), { ok: false });
    assert.deepEqual(normalizeCredits('abc'), { ok: false });
  });
});

describe('normalizeText', () => {
  it('recorta y colapsa espacios y tabuladores', () => {
    assert.equal(normalizeText('  Dra.   Vargas '), 'Dra. Vargas');
    assert.equal(normalizeText('\t1007-2016-1748106'), '1007-2016-1748106');
    assert.equal(normalizeText('Karola Adriana '), 'Karola Adriana');
  });

  it('devuelve undefined para vacíos', () => {
    assert.equal(normalizeText('   '), undefined);
    assert.equal(normalizeText('\t\n'), undefined);
    assert.equal(normalizeText(undefined), undefined);
  });
});

describe('mapLegacyUser', () => {
  it('mapea paciente con perfil, credenciales y saldo', () => {
    const result = mapLegacyUser(baseRecord(), TENANT, 0);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const value = result.value;
    assert.equal(value.login, 'paciente.legacy');
    assert.equal(value.email, 'paciente@example.com');
    assert.deepEqual(value.roles, [Role.ROLE_CLI]);
    assert.equal(value.status, UserStatus.ACTIVE);
    assert.equal(value.id, '00000000-0000-0000-0000-00000000aa01');
    assert.equal(value.client?.id, '00000000-0000-0000-0000-00000000bb01');
    assert.equal(value.client?.primerLogin, true);
    assert.equal(value.credits, 8);
    assert.equal(result.warnings.length, 0);
  });

  it('usa la cédula como login si no hay usuario', () => {
    const result = mapLegacyUser(baseRecord({ login: undefined }), TENANT, 0);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.value.login, '1710034065');
  });

  it('rechaza un registro sin hash válido', () => {
    const result = mapLegacyUser(baseRecord({ passwordHash: '1234' }), TENANT, 0);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.ok(result.issues.some((item) => item.code === 'INVALID_PASSWORD_HASH'));
    }
  });

  it('rechaza roles desconocidos para no conceder permisos por error', () => {
    const result = mapLegacyUser(baseRecord({ roles: 'ROLE_CLI,ROLE_ROOT' }), TENANT, 0);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.ok(result.issues.some((item) => item.code === 'UNKNOWN_ROLE'));
    }
  });

  it('acepta roles de secretaría, laboratorio e institución y avisa que su perfil no se importa', () => {
    const result = mapLegacyUser(
      baseRecord({ roles: 'ROLE_SEC', cliente: undefined }),
      TENANT,
      0,
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value.roles, [Role.ROLE_SEC]);
    assert.equal(result.value.client, null);
    assert.ok(result.warnings.some((item) => item.code === 'PROFILE_UNMAPPED'));
  });

  it('rechaza un perfil sin nombres', () => {
    const result = mapLegacyUser(
      baseRecord({ cliente: { cedula: '1710034065' } }),
      TENANT,
      0,
    );
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.ok(result.issues.some((item) => item.code === 'MISSING_NAMES'));
    }
  });

  it('mapea médico con sus banderas y sin perfil de paciente', () => {
    const result = mapLegacyUser(
      baseRecord({
        roles: 'ROLE_MED',
        cliente: undefined,
        doctor: {
          id: '00000000-0000-0000-0000-00000000cc01',
          nombres: 'Carlos',
          apellidos: 'Mena',
          msp: 'MSP-1234',
          medVisible: false,
        },
      }),
      TENANT,
      0,
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.client, null);
    assert.equal(result.value.doctor?.msp, 'MSP-1234');
    assert.equal(result.value.doctor?.medActivo, true);
    assert.equal(result.value.doctor?.medVisible, false);
    assert.equal(result.value.credits, 0);
  });

  it('avisa si hay créditos sin perfil de paciente', () => {
    const result = mapLegacyUser(
      baseRecord({ roles: 'ROLE_ADMIN', cliente: undefined, totalCreditos: 4 }),
      TENANT,
      0,
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.ok(result.warnings.some((item) => item.code === 'CREDITS_WITHOUT_CLIENT'));
    }
  });

  it('limpia espacios y tabuladores del perfil', () => {
    const result = mapLegacyUser(
      baseRecord({
        roles: 'ROLE_MED',
        cliente: undefined,
        doctor: {
          nombres: '  Carlos   Andrés ',
          apellidos: 'Mena ',
          msp: '\tMSP-1234 ',
          titulo_honorifico: 'Dr. ',
        },
      }),
      TENANT,
      0,
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.doctor?.nombres, 'Carlos Andrés');
    assert.equal(result.value.doctor?.apellidos, 'Mena');
    assert.equal(result.value.doctor?.msp, 'MSP-1234');
    assert.equal(result.value.doctor?.tituloHonorifico, 'Dr.');
  });

  it('conserva los nombres propios de cada perfil', () => {
    const result = mapLegacyUser(
      baseRecord({
        roles: 'ROLE_CLI,ROLE_MED',
        doctor: {
          id: '00000000-0000-0000-0000-00000000cc02',
          nombres: 'Ana María',
          apellidos: 'Pérez',
          msp: 'MSP-5678',
        },
      }),
      TENANT,
      0,
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.client?.nombres, 'Ana');
    assert.equal(result.value.doctor?.nombres, 'Ana María');
  });

  it('respeta id de usuario inválido como error', () => {
    const result = mapLegacyUser(baseRecord({ id: 'usuario-123' }), TENANT, 0);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.ok(result.issues.some((item) => item.code === 'INVALID_ID'));
    }
  });
});

describe('detectExportDuplicates', () => {
  it('bloquea el segundo registro con el mismo login, correo o cédula', () => {
    const first = baseRecord();
    const sameLogin = baseRecord({ email: 'otro@example.com', cliente: { cedula: '0999999999' } });
    const sameEmail = baseRecord({ login: 'otro.login', cliente: { cedula: '0888888888' } });
    const sameCedula = baseRecord({ login: 'tercer.login', email: 'tercero@example.com' });

    const blocked = detectExportDuplicates([first, sameLogin, sameEmail, sameCedula]);
    assert.ok(blocked.get(1)?.some((item) => item.code === 'DUPLICATE_LOGIN'));
    assert.ok(blocked.get(2)?.some((item) => item.code === 'DUPLICATE_EMAIL'));
    assert.ok(blocked.get(3)?.some((item) => item.code === 'DUPLICATE_CEDULA'));
    assert.equal(blocked.get(0), undefined);
  });

  it('no considera duplicado un correo nulo', () => {
    const blocked = detectExportDuplicates([
      baseRecord({ email: null }),
      baseRecord({ login: 'otro', email: null, cliente: { cedula: '0777777777' } }),
    ]);
    assert.equal(blocked.size, 0);
  });
});

describe('maskIdentifier', () => {
  it('es estable y no expone el identificador', () => {
    const login = '1710034065';
    const masked = maskIdentifier(login);
    assert.equal(masked, maskIdentifier(login));
    assert.equal(masked.length, 10);
    assert.ok(!masked.includes(login));
  });
});
