#!/usr/bin/env node
/**
 * Smoke test de la API contra una instancia real (local o CI).
 *
 * Cubre el camino crítico: salud, login, catálogo, disponibilidad, reserva con
 * créditos, saldo y cancelación con reembolso.
 *
 * Uso:
 *   node scripts/smoke.mjs
 *   API_URL=http://localhost:4000/api/v1 TENANT=medpal node scripts/smoke.mjs
 */

const API_URL = (process.env.API_URL ?? 'http://localhost:4000/api/v1').replace(/\/+$/, '');
const TENANT = process.env.TENANT ?? 'medpal';
const USER = process.env.SMOKE_USER ?? 'paciente';
const PASSWORD = process.env.SMOKE_PASSWORD ?? 'Medpal2026!';
const TIMEZONE = process.env.SMOKE_TIMEZONE ?? 'America/Guayaquil';

let failures = 0;

function ok(label, detail = '') {
  console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, error) {
  failures += 1;
  // Marcar el fallo de inmediato: hay salidas tempranas que no llegan al resumen final.
  process.exitCode = 1;
  console.error(`  ✗ ${label} — ${error instanceof Error ? error.message : String(error)}`);
}

async function step(label, action) {
  try {
    const value = await action();
    ok(label);
    return value;
  } catch (error) {
    fail(label, error);
    return undefined;
  }
}

async function request(method, path, { token, body, headers = {}, expect = [200] } = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json, application/problem+json',
      'x-tenant-id': TENANT,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;

  if (!expect.includes(response.status)) {
    const detail =
      data && typeof data === 'object' && 'detail' in data ? data.detail : text.slice(0, 200);
    throw new Error(`HTTP ${response.status} en ${method} ${path}: ${detail}`);
  }

  return { status: response.status, data };
}

function todayInTenant() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function addDays(dateString, days) {
  const [year, month, day] = dateString.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

async function main() {
  console.log(`Smoke test · ${API_URL} · tenant ${TENANT}\n`);

  const ready = await step('GET /health/ready', async () => {
    const { data } = await request('GET', '/health/ready');
    if (data.status !== 'ok') throw new Error(`estado ${data.status}`);
    return data;
  });

  const login = await step('POST /auth/login', async () => {
    const { data } = await request('POST', '/auth/login', {
      body: { identifier: USER, password: PASSWORD },
    });
    if (!data.accessToken) throw new Error('sin accessToken');
    return data;
  });

  const token = login?.accessToken;

  // Verificación opcional de una cuenta importada desde el backend legacy.
  const IMPORTED_USER = process.env.SMOKE_IMPORTED_USER;
  const IMPORTED_PASSWORD = process.env.SMOKE_IMPORTED_PASSWORD ?? PASSWORD;
  const IMPORTED_BALANCE = process.env.SMOKE_IMPORTED_BALANCE
    ? Number(process.env.SMOKE_IMPORTED_BALANCE)
    : null;

  if (IMPORTED_USER) {
    const imported = await step('POST /auth/login (usuario importado)', async () => {
      const { data } = await request('POST', '/auth/login', {
        body: { identifier: IMPORTED_USER, password: IMPORTED_PASSWORD },
      });
      if (!data.accessToken) throw new Error('sin accessToken');
      if (!Array.isArray(data.user?.roles) || data.user.roles.length === 0) {
        throw new Error('la respuesta no trae roles');
      }
      return data;
    });

    if (imported && IMPORTED_BALANCE !== null) {
      await step('GET /credits/balance (saldo importado)', async () => {
        const { data } = await request('GET', '/credits/balance', {
          token: imported.accessToken,
        });
        if (data.balance !== IMPORTED_BALANCE) {
          throw new Error(`saldo ${data.balance}, se esperaba ${IMPORTED_BALANCE}`);
        }
        return data;
      });
    }
  }

  // ── Auth de profesionales ──
  if (token) {
    await step('GET /auth/me?role=ROLE_CLI (código legacy 4)', async () => {
      const { data } = await request('GET', '/auth/me?role=ROLE_CLI', { token });
      if (data.activeRole !== 'ROLE_CLI' || data.legacyRoleCode !== 4) {
        throw new Error(`rol activo ${data.activeRole}/${data.legacyRoleCode}`);
      }
      return data;
    });
  }

  const professionalPassword = 'Medpal2026!Smoke';
  const smokeSuffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  const doctorLogin = `smoke.med.${smokeSuffix}`;
  const doctorEmail = `${doctorLogin}@example.com`;
  const doctorCedula = `17${String(Date.now()).slice(-8)}`;
  const doctorRegistration = await step('POST /auth/register/doctor', async () => {
    const { data } = await request('POST', '/auth/register/doctor', {
      expect: [201],
      body: {
        login: doctorLogin,
        email: doctorEmail,
        password: professionalPassword,
        nombres: 'Smoke',
        apellidos: 'Médico',
        cedulaIdentidad: doctorCedula,
        msp: 'MSP-SMOKE',
        codigoSenescyt: 'SENESCYT-SMOKE',
      },
    });
    if (data.activationRequired !== true) throw new Error('la cuenta no nació pendiente');
    if (!data.user || data.user.status !== 'PENDING') throw new Error('estado de usuario inesperado');
    if (!Array.isArray(data.user.roles) || !data.user.roles.includes('ROLE_MED')) {
      throw new Error('el usuario no tiene ROLE_MED');
    }
    if (data.user.doctor?.medVisible !== false || data.user.doctor?.medActivo !== true) {
      throw new Error('banderas del médico nuevo incorrectas');
    }
    if (data.accessToken) throw new Error('el registro no debe iniciar sesión');
    if (!data.activationToken) throw new Error('sin activationToken en desarrollo');
    return data;
  });

  if (doctorRegistration) {
    await step('POST /auth/login (médico pendiente → 403)', async () => {
      const { status } = await request('POST', '/auth/login', {
        body: { identifier: doctorLogin, password: professionalPassword },
        expect: [403],
      });
      if (status !== 403) throw new Error(`estado ${status}`);
    });

    const resent = await step('POST /auth/activate/resend (invalida el código anterior)', async () => {
      const { data } = await request('POST', '/auth/activate/resend', {
        body: { identifier: doctorLogin },
        expect: [202],
      });
      if (!data.activationToken) throw new Error('sin activationToken en desarrollo');
      if (data.activationToken === doctorRegistration.activationToken) {
        throw new Error('el reenvío no renovó el código');
      }
      return data;
    });

    await step('POST /auth/activate/resend (cuenta inexistente → 202 genérico)', async () => {
      const { data } = await request('POST', '/auth/activate/resend', {
        body: { identifier: `noexiste.${smokeSuffix}` },
        expect: [202],
      });
      if (!data.message) throw new Error('sin mensaje genérico');
      if (data.activationToken) throw new Error('no debe exponer token de una cuenta inexistente');
    });

    await step('POST /auth/activate (código anterior → 400)', async () => {
      await request('POST', '/auth/activate', {
        body: { token: doctorRegistration.activationToken },
        expect: [400],
      });
    });

    if (resent) {
      await step('POST /auth/activate (activa la cuenta)', async () => {
        const { data } = await request('POST', '/auth/activate', {
          body: { token: resent.activationToken },
          expect: [200],
        });
        if (data.activated !== true || data.user?.status !== 'ACTIVE') {
          throw new Error('la cuenta no quedó activa');
        }
        return data;
      });

      await step('POST /auth/activate (código reutilizado → 400)', async () => {
        await request('POST', '/auth/activate', {
          body: { token: resent.activationToken },
          expect: [400],
        });
      });
    }

    const doctorSession = await step('POST /auth/login (médico activado)', async () => {
      const { data } = await request('POST', '/auth/login', {
        body: { identifier: doctorLogin, password: professionalPassword },
      });
      if (!data.accessToken) throw new Error('sin accessToken');
      if (!data.user?.roles?.includes('ROLE_MED') || !data.user.doctor) {
        throw new Error('respuesta sin rol o perfil de médico');
      }
      return data;
    });

    if (doctorSession) {
      await step('GET /auth/me?role=ROLE_MED (código legacy 1)', async () => {
        const { data } = await request('GET', '/auth/me?role=ROLE_MED', {
          token: doctorSession.accessToken,
        });
        if (data.activeRole !== 'ROLE_MED' || data.legacyRoleCode !== 1) {
          throw new Error(`rol activo ${data.activeRole}/${data.legacyRoleCode}`);
        }
        return data;
      });

      await step('GET /auth/me?role=ROLE_INS (rol no asignado → 403)', async () => {
        await request('GET', '/auth/me?role=ROLE_INS', {
          token: doctorSession.accessToken,
          expect: [403],
        });
      });

      await step('GET /auth/me?role=ROLE_ROOT (rol inexistente → 400)', async () => {
        await request('GET', '/auth/me?role=ROLE_ROOT', {
          token: doctorSession.accessToken,
          expect: [400],
        });
      });

      await step('GET /auth/me (rol activo por defecto)', async () => {
        const { data } = await request('GET', '/auth/me', {
          token: doctorSession.accessToken,
        });
        if (data.activeRole !== 'ROLE_MED' || data.legacyRoleCode !== 1) {
          throw new Error(`rol activo por defecto ${data.activeRole}/${data.legacyRoleCode}`);
        }
        return data;
      });
    }

    await step('POST /auth/register/doctor (duplicado → 409)', async () => {
      await request('POST', '/auth/register/doctor', {
        expect: [409],
        body: {
          login: doctorLogin,
          email: `otro.${doctorEmail}`,
          password: professionalPassword,
          nombres: 'Otro',
          apellidos: 'Médico',
        },
      });
    });
  }

  const institutionLogin = `smoke.ins.${smokeSuffix}`;
  const institutionRuc = `179${String(Date.now()).slice(-10)}`;
  const institutionRegistration = await step('POST /auth/register/institution', async () => {
    const { data } = await request('POST', '/auth/register/institution', {
      expect: [201],
      body: {
        login: institutionLogin,
        email: `${institutionLogin}@example.com`,
        password: professionalPassword,
        nombre: 'Clínica Smoke',
        razonSocial: 'Clínica Smoke S.A.',
        ruc: institutionRuc,
        telefono: '+593 2 555 0000',
        direccion: 'Av. Prueba 123',
        ciudad: 'Quito',
      },
    });
    if (data.activationRequired !== true || data.user?.status !== 'PENDING') {
      throw new Error('la institución no nació pendiente');
    }
    if (!data.user.roles?.includes('ROLE_INS') || data.user.institution?.ruc !== institutionRuc) {
      throw new Error('perfil de institución incompleto');
    }
    if (!data.activationToken) throw new Error('sin activationToken en desarrollo');
    return data;
  });

  if (institutionRegistration) {
    const institutionActivated = await step('POST /auth/activate (institución)', async () => {
      const { data } = await request('POST', '/auth/activate', {
        body: { token: institutionRegistration.activationToken },
        expect: [200],
      });
      if (data.activated !== true || data.user?.status !== 'ACTIVE') {
        throw new Error('la institución no quedó activa');
      }
      return data;
    });

    if (institutionActivated) {
      const institutionSession = await step('POST /auth/login (institución)', async () => {
        const { data } = await request('POST', '/auth/login', {
          body: { identifier: institutionLogin, password: professionalPassword },
        });
        if (!data.accessToken) throw new Error('sin accessToken');
        if (!data.user?.roles?.includes('ROLE_INS') || !data.user.institution) {
          throw new Error('respuesta sin rol o perfil de institución');
        }
        return data;
      });

      if (institutionSession) {
        await step('GET /auth/me?role=ROLE_INS (código legacy 7)', async () => {
          const { data } = await request('GET', '/auth/me?role=ROLE_INS', {
            token: institutionSession.accessToken,
          });
          if (data.activeRole !== 'ROLE_INS' || data.legacyRoleCode !== 7) {
            throw new Error(`rol activo ${data.activeRole}/${data.legacyRoleCode}`);
          }
          return data;
        });
      }
    }
  }

  // Usuarios demo con perfil: secretaría, laboratorio e institución.
  const demoProfiles = [
    { login: 'secretaria', role: 'ROLE_SEC', code: 2, profile: 'secretary' },
    { login: 'laboratorista', role: 'ROLE_LAB', code: 3, profile: 'laboratoryTechnician' },
    { login: 'institucion', role: 'ROLE_INS', code: 7, profile: 'institution' },
  ];
  const demoTokens = {};
  for (const demo of demoProfiles) {
    const demoSession = await step(`POST /auth/login (${demo.login})`, async () => {
      const { data } = await request('POST', '/auth/login', {
        body: { identifier: demo.login, password: PASSWORD },
      });
      if (!data.accessToken) throw new Error('sin accessToken');
      if (!data.user?.[demo.profile]) {
        throw new Error(`la respuesta no trae ${demo.profile}`);
      }
      return data;
    });

    if (demoSession) {
      demoTokens[demo.login] = demoSession.accessToken;
      await step(`GET /auth/me?role=${demo.role} (usuario demo)`, async () => {
        const { data } = await request('GET', `/auth/me?role=${demo.role}`, {
          token: demoSession.accessToken,
        });
        if (data.activeRole !== demo.role || data.legacyRoleCode !== demo.code) {
          throw new Error(`rol activo ${data.activeRole}/${data.legacyRoleCode}`);
        }
        if (!data[demo.profile]) throw new Error(`me sin ${demo.profile}`);
        if (
          demo.login === 'institucion' &&
          (!data.institution.razonSocial || !data.institution.ruc)
        ) {
          throw new Error('institución demo sin razón social o RUC');
        }
        return data;
      });
    }
  }

  if (demoTokens.secretaria) {
    await step('GET /auth/me?role=ROLE_ADMIN (rol no asignado a secretaría → 403)', async () => {
      await request('GET', '/auth/me?role=ROLE_ADMIN', {
        token: demoTokens.secretaria,
        expect: [403],
      });
    });
  }

  const specialties = await step('GET /catalog/specialties', async () => {
    const { data } = await request('GET', '/catalog/specialties');
    if (!Array.isArray(data.items) || data.items.length === 0) {
      throw new Error('catálogo vacío (¿falta el seed?)');
    }
    return data.items;
  });

  await step('GET /catalog/tree', async () => {
    const { data } = await request('GET', '/catalog/tree');
    if (!Array.isArray(data.categories) || !Array.isArray(data.uncategorized)) {
      throw new Error('respuesta sin categories/uncategorized');
    }
    if (data.categories.length === 0) {
      throw new Error('sin categorías (¿falta el seed?)');
    }
    const empty = data.categories.find((item) => item.specialties?.length === 0);
    if (empty) throw new Error(`categoría sin especialidades: ${empty.nombre}`);
    const noCount = data.categories
      .flatMap((item) => item.specialties)
      .find((item) => typeof item.doctorsCount !== 'number');
    if (noCount) throw new Error('especialidad sin doctorsCount');
    return data;
  });

  const doctors = await step('GET /catalog/doctors', async () => {
    const { data } = await request('GET', '/catalog/doctors', { expect: [200] });
    if (!Array.isArray(data.items) || data.items.length === 0) {
      throw new Error('sin médicos (¿falta el seed?)');
    }
    return data.items;
  });

  const doctor = await step('GET /catalog/doctors/{id}', async () => {
    // El catálogo puede traer médicos importados sin oficinas; buscar uno que sí tenga.
    for (const card of doctors ?? []) {
      const { data } = await request('GET', `/catalog/doctors/${card.id}`);
      if (Array.isArray(data.offices) && data.offices.length > 0) {
        return data;
      }
    }
    throw new Error('ningún médico del catálogo tiene oficinas');
  });

  const office = doctor?.offices?.[0];

  const availability = await step('GET /appointments/availability/{officeId}', async () => {
    const from = todayInTenant();
    const to = addDays(from, 13);
    const { data } = await request(
      'GET',
      `/appointments/availability/${office.id}?from=${from}&to=${to}`,
    );
    if (!Array.isArray(data.days)) throw new Error('respuesta sin días');
    return data;
  });

  const slot = availability?.days
    ?.flatMap((day) => day.slots ?? [])
    .find((candidate) => candidate.available);

  if (!slot) {
    fail('franja disponible', new Error('no hay franjas libres en 14 días (revisa horarios del seed)'));
    return;
  }
  ok('franja disponible', slot.startAt);

  const idempotencyKey = `smoke-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const appointment = await step('POST /appointments (con créditos)', async () => {
    const { status, data } = await request('POST', '/appointments', {
      token,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { officeId: office.id, startAt: slot.startAt, useCredits: true },
      expect: [201],
    });
    if (!data.id) throw new Error(`respuesta ${status} sin id`);
    if (!['APPROVED', 'PENDING_PAYMENT'].includes(data.status)) {
      throw new Error(`estado inesperado ${data.status}`);
    }
    return data;
  });

  if (appointment) {
    const replay = await step('POST /appointments repetido (idempotencia)', async () => {
      const { data } = await request('POST', '/appointments', {
        token,
        headers: { 'Idempotency-Key': idempotencyKey },
        body: { officeId: office.id, startAt: slot.startAt, useCredits: true },
        expect: [201],
      });
      if (data.id !== appointment.id) {
        throw new Error(`se creó otra cita: ${data.id} != ${appointment.id}`);
      }
      return data;
    });

    if (!replay) {
      // Si falló la idempotencia, no seguimos dejando basura.
      await request('POST', `/appointments/${appointment.id}/cancel`, {
        token,
        body: { reason: 'smoke: limpieza' },
        expect: [200, 201, 409],
      }).catch(() => undefined);
      return;
    }
  }

  const balanceAfterBooking = await step('GET /credits/balance', async () => {
    const { data } = await request('GET', '/credits/balance', { token });
    if (typeof data.balance !== 'number') throw new Error('saldo inválido');
    return data;
  });

  if (appointment?.canCancel) {
    await step('POST /appointments/{id}/cancel (reembolso)', async () => {
      const { data } = await request('POST', `/appointments/${appointment.id}/cancel`, {
        token,
        body: { reason: 'smoke test' },
        expect: [200, 201],
      });
      if (data.status !== 'CANCELLED') throw new Error(`estado ${data.status}`);
      return data;
    });

    if (balanceAfterBooking) {
      await step('GET /credits/balance tras cancelar', async () => {
        const { data } = await request('GET', '/credits/balance', { token });
        if (data.balance < balanceAfterBooking.balance) {
          throw new Error(`los créditos no volvieron: ${data.balance} < ${balanceAfterBooking.balance}`);
        }
        return data;
      });
    }
  } else if (appointment) {
    console.log('  · cancelación omitida: la cita está fuera de la ventana o ya expiró');
    await request('POST', `/appointments/${appointment.id}/cancel`, {
      token,
      body: { reason: 'smoke: limpieza' },
      expect: [200, 201, 409],
    }).catch(() => undefined);
  }

  console.log(
    failures === 0
      ? `\nSmoke test OK${typeof ready?.uptimeSeconds === 'number' ? ` · uptime ${ready.uptimeSeconds}s` : ''}`
      : `\nSmoke test con ${failures} fallo(s)`,
  );

  if (failures > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('Smoke test abortado:', error);
  process.exit(1);
});
