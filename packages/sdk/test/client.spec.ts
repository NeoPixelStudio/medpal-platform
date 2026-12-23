import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MedpalApiError, MedpalClient } from '../src/index';

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

type Handler = (call: RecordedCall) => Response | Promise<Response>;

function fakeFetch(handler: Handler) {
  const calls: RecordedCall[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(init?.headers ?? {})) {
      headers[key.toLowerCase()] = String(value);
    }
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { impl, calls };
}

function json(data: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': contentType },
  });
}

const AUTH_RESPONSE = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  tokenType: 'Bearer',
  expiresIn: 900,
  user: {
    id: 'u1',
    login: 'paciente',
    email: 'paciente@medpal.com.ec',
    roles: ['ROLE_CLI'],
    status: 'ACTIVE',
    client: null,
    doctor: null,
    secretary: null,
    laboratoryTechnician: null,
    institution: null,
  },
};

describe('MedpalClient', () => {
  it('envía tenant y credenciales al iniciar sesión', async () => {
    const { impl, calls } = fakeFetch(() => json(AUTH_RESPONSE));
    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1/',
      tenantId: 'medpal',
      fetch: impl,
    });

    const response = await client.login({ identifier: 'paciente', password: 'secreto123' });

    assert.equal(response.accessToken, 'access-1');
    assert.equal(client.accessTokenValue, 'access-1');
    assert.equal(client.refreshToken, 'refresh-1');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.test/api/v1/auth/login');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].headers['x-tenant-id'], 'medpal');
    assert.deepEqual(JSON.parse(calls[0].body ?? '{}'), {
      identifier: 'paciente',
      password: 'secreto123',
    });
  });

  it('construye la query omitiendo valores vacíos', async () => {
    const { impl, calls } = fakeFetch(() =>
      json({ items: [], meta: { total: 0, page: 1, pageSize: 20, totalPages: 0 } }),
    );
    const client = new MedpalClient({ baseUrl: 'https://api.test/api/v1', fetch: impl });

    await client.listDoctors({ city: 'Quito', page: 2, q: '' });

    const url = new URL(calls[0].url);
    assert.equal(url.pathname, '/api/v1/catalog/doctors');
    assert.equal(url.searchParams.get('city'), 'Quito');
    assert.equal(url.searchParams.get('page'), '2');
    assert.equal(url.searchParams.has('q'), false);
    assert.equal(url.searchParams.has('specialtyId'), false);
  });

  it('adjunta el token Bearer en rutas autenticadas', async () => {
    const { impl, calls } = fakeFetch(() => json({ balance: 4, movements: 1, updatedAt: null }));
    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      accessToken: 'token-abc',
      fetch: impl,
    });

    await client.getCreditBalance();

    assert.equal(calls[0].headers.authorization, 'Bearer token-abc');
  });

  it('propaga la Idempotency-Key en la reserva', async () => {
    const { impl, calls } = fakeFetch(() => json({ id: 'a1' }, 201));
    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      accessToken: 'token-abc',
      fetch: impl,
    });

    await client.createAppointment(
      { officeId: 'o1', startAt: '2026-12-16T14:00:00.000Z' },
      'clave-001',
    );

    assert.equal(calls[0].headers['idempotency-key'], 'clave-001');
  });

  it('registra un médico pendiente sin iniciar sesión', async () => {
    const registration = {
      user: {
        id: 'u2',
        login: 'dra.nueva',
        email: 'dra.nueva@example.com',
        roles: ['ROLE_MED'],
        status: 'PENDING',
        client: null,
        doctor: {
          id: 'd2',
          nombres: 'Ana',
          apellidos: 'Nueva',
          medVisible: false,
          medActivo: true,
        },
        secretary: null,
        laboratoryTechnician: null,
        institution: null,
      },
      activationRequired: true,
      activationExpiresAt: '2026-12-25T12:00:00.000Z',
      activationToken: 'codigo-1',
    };
    const { impl, calls } = fakeFetch(() => json(registration, 201));
    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      tenantId: 'medpal',
      fetch: impl,
    });

    await client.registerDoctor({
      login: 'dra.nueva',
      email: 'dra.nueva@example.com',
      password: 'secreto12345',
      nombres: 'Ana',
      apellidos: 'Nueva',
      msp: 'MSP-2000',
    });

    assert.equal(calls[0].url, 'https://api.test/api/v1/auth/register/doctor');
    assert.equal(calls[0].headers['x-tenant-id'], 'medpal');
    assert.equal(calls[0].headers.authorization, undefined);
    assert.equal(JSON.parse(calls[0].body ?? '{}').role, undefined);
    assert.equal(client.accessTokenValue, undefined);
  });

  it('activa la cuenta y pide el perfil con el rol activo', async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.url.endsWith('/auth/activate')) {
        return json({ activated: true, user: { id: 'u2', status: 'ACTIVE' } });
      }
      if (call.url.includes('/auth/activate/resend')) {
        return json({ message: 'genérico' }, 202);
      }
      return json({
        ...AUTH_RESPONSE.user,
        activeRole: 'ROLE_MED',
        legacyRoleCode: 1,
        tenant: {
          id: 't1',
          slug: 'medpal',
          name: 'Medpal',
          timezone: 'America/Guayaquil',
          currency: 'USD',
        },
      });
    });
    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      accessToken: 'token-abc',
      fetch: impl,
    });

    await client.activateAccount('codigo-nuevo');
    await client.resendActivation('dra.nueva');
    const me = await client.me('ROLE_MED');

    assert.deepEqual(JSON.parse(calls[0].body ?? '{}'), { token: 'codigo-nuevo' });
    assert.deepEqual(JSON.parse(calls[1].body ?? '{}'), { identifier: 'dra.nueva' });
    assert.equal(calls[1].headers.authorization, undefined);
    const meUrl = new URL(calls[2].url);
    assert.equal(meUrl.pathname, '/api/v1/auth/me');
    assert.equal(meUrl.searchParams.get('role'), 'ROLE_MED');
    assert.equal(me.activeRole, 'ROLE_MED');
    assert.equal(me.legacyRoleCode, 1);
  });

  it('convierte un problema RFC 7807 en MedpalApiError', async () => {
    const problem = {
      type: 'https://errors.medpal.ec/conflicto',
      title: 'Conflicto',
      status: 409,
      detail: 'La franja ya está reservada',
      instance: '/api/v1/appointments',
      requestId: 'req-1',
    };
    const { impl } = fakeFetch(() => json(problem, 409, 'application/problem+json'));
    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      accessToken: 'token-abc',
      fetch: impl,
    });

    await assert.rejects(
      () => client.createAppointment({ officeId: 'o1', startAt: '2026-12-16T14:00:00.000Z' }),
      (error: unknown) => {
        assert.ok(error instanceof MedpalApiError);
        assert.equal(error.status, 409);
        assert.equal(error.message, 'La franja ya está reservada');
        assert.equal(error.problem?.requestId, 'req-1');
        return true;
      },
    );
  });

  it('renueva la sesión una vez ante un 401 y repite la petición', async () => {
    let attempts = 0;
    const { impl, calls } = fakeFetch((call) => {
      if (call.url.endsWith('/auth/refresh')) {
        return json({ ...AUTH_RESPONSE, accessToken: 'access-2', refreshToken: 'refresh-2' });
      }
      attempts += 1;
      if (attempts === 1) {
        return json({ title: 'No autenticado', status: 401, detail: 'Token expirado' }, 401);
      }
      return json({ balance: 10, movements: 0, updatedAt: null });
    });

    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      accessToken: 'viejo',
      refreshToken: 'refresh-1',
      fetch: impl,
    });

    const balance = await client.getCreditBalance();

    assert.equal(balance.balance, 10);
    assert.equal(client.accessTokenValue, 'access-2');
    assert.deepEqual(
      calls.map((call) => new URL(call.url).pathname),
      ['/api/v1/credits/balance', '/api/v1/auth/refresh', '/api/v1/credits/balance'],
    );
    assert.equal(calls[2].headers.authorization, 'Bearer access-2');
  });

  it('no reintenta si el refresh falla y limpia los tokens', async () => {
    const { impl, calls } = fakeFetch((call) => {
      if (call.url.endsWith('/auth/refresh')) {
        return json({ title: 'No autenticado', status: 401, detail: 'Sesión revocada' }, 401);
      }
      return json({ title: 'No autenticado', status: 401, detail: 'Token expirado' }, 401);
    });

    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      accessToken: 'viejo',
      refreshToken: 'refresh-1',
      fetch: impl,
    });

    await assert.rejects(() => client.me(), (error: unknown) => {
      assert.ok(error instanceof MedpalApiError);
      assert.equal(error.status, 401);
      return true;
    });
    assert.equal(client.accessTokenValue, undefined);
    assert.equal(client.refreshToken, undefined);
    assert.equal(calls.length, 2);
  });

  it('traduce el timeout a MedpalApiError con estado 0', async () => {
    const impl = (async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    }) as typeof fetch;

    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      timeoutMs: 5,
      fetch: impl,
    });

    await assert.rejects(() => client.health(), (error: unknown) => {
      assert.ok(error instanceof MedpalApiError);
      assert.equal(error.status, 0);
      assert.match(error.message, /Tiempo de espera agotado/);
      return true;
    });
  });

  it('devuelve undefined sin intentar parsear un 204', async () => {
    const { impl } = fakeFetch(() => new Response(null, { status: 204 }));
    const client = new MedpalClient({
      baseUrl: 'https://api.test/api/v1',
      accessToken: 'token-abc',
      fetch: impl,
    });

    const result = await client.changePassword({
      currentPassword: 'actual123',
      newPassword: 'nueva12345',
    });

    assert.equal(result, undefined);
    assert.equal(client.accessTokenValue, undefined);
  });
});
