# Operación

## Variables de entorno

La API valida el entorno al arrancar y falla si falta algo crítico.

| Variable | Obligatoria | Descripción |
|---|---|---|
| `NODE_ENV` | — | `development` / `test` / `production` |
| `PORT` | — | Puerto HTTP (4000 por defecto) |
| `API_PUBLIC_URL` | — | URL pública (docs y enlaces) |
| `CORS_ORIGINS` | — | Lista separada por comas |
| `LOG_LEVEL` | — | `error`…`verbose` |
| `DATABASE_URL` | ✅ | PostgreSQL con `schema=public` |
| `REDIS_URL` | — | Redis (colas, pendiente) |
| `JWT_ACCESS_SECRET` | ✅ | ≥ 16 caracteres en dev, ≥ 32 en producción |
| `JWT_REFRESH_SECRET` | ✅ | Distinto del anterior |
| `JWT_ACCESS_TTL` | — | `15m` por defecto |
| `JWT_REFRESH_TTL` | — | `30d` por defecto |
| `AUTH_ACTIVATION_TTL` | — | Vigencia del código de activación de cuentas profesionales (`48h` por defecto) |
| `DEFAULT_TENANT_SLUG` | — | `medpal` |
| `ENABLE_INPROCESS_JOBS` | — | `true` activa el barrido de citas vencidas |
| `PAYPHONE_BASE_URL` | — | Base del checkout del proveedor |
| `PAYPHONE_WEBHOOK_SECRET` | — | Secreto HMAC del webhook |
| `MEDPAL_API_URL` | Gateway | Base de la API para el agente |
| `MEDPAL_AGENT_TOKEN` | Gateway | Token del usuario de soporte |
| `AGENT_MODE` | Gateway | `readonly` por defecto |
| `AGENT_AUDIT_LOG` | Gateway | Ruta del JSONL de auditoría |

En producción, el arranque rechaza secretos de ejemplo y secretos JWT iguales.

## Base de datos

```bash
npm run db:generate          # cliente Prisma
npm run db:migrate -w @medpal/api   # aplica migraciones pendientes (deploy)
npm run db:seed              # datos demo idempotentes
npm run db:import:legacy -- --file <ruta>   # usuarios legacy (simula; --apply escribe)
```

Para desarrollo y cambios de esquema:

```bash
npm run db:migrate:dev -w @medpal/api -- --name nombre_del_cambio
```

La migración inicial (`20261211000000_init`) incluye:

- extensión `vector`;
- índice único parcial para evitar doble reserva por oficina y franja;
- `CHECK (balance >= 0)` en `credit_accounts`;
- `CHECK (endAt > startAt)` en `appointments`.

La migración `20261214000000_catalog_categories` añade las tablas `categories`
y `specialty_categories`; es aditiva y no toca ninguna tabla existente.

La migración `20261223120000_professional_auth` añade `ROLE_SEC`, `ROLE_LAB` y
`ROLE_INS` al enum `roles`, las tablas `secretaries` y `laboratory_technicians`,
el vínculo `institutions.user_id` (con razón social y RUC), la cédula/código
SENESCYT del médico y el código de activación en `users`; es aditiva.

### Reconstruir la migración inicial

```bash
npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script
```

Luego añade a mano las restricciones SQL anteriores (Prisma no las expresa).

## Jobs

- `ENABLE_INPROCESS_JOBS=true` activa un barrido en proceso cada 60 s que expira citas `PENDING_PAYMENT` vencidas y devuelve sus créditos.
- En producción debe moverse a un worker (BullMQ) con una sola ejecución por intervalo. El servicio ya está aislado (`AppointmentExpiryService`).

## Seguridad operativa

- Secretos en Vault/Secrets Manager; nunca en el repositorio.
- TLS obligatorio; HSTS en el edge.
- Backups de PostgreSQL con restauración probada.
- Rotación de secretos JWT con ventana de convivencia (pendiente: claves por `kid`).
- Rate limit global activo (300 req/min) y límites más estrictos en login/registro.
- Logs estructurados con `requestId`; no se registran tokens ni cuerpos sensibles.

## Verificación

```bash
npm test        # unitarias: zonas horarias, dinero, paginación y SDK
npm run lint    # typecheck de los tres paquetes
npm run build
```

Smoke test contra una API en marcha (local o staging):

```bash
API_URL=http://localhost:4000/api/v1 node scripts/smoke.mjs
```

Cubre: `/health/ready`, login, catálogo, disponibilidad, reserva idempotente con
créditos, saldo, cancelación con reembolso y auth de profesionales (registro de
médico e institución, cuenta pendiente `403`, reenvío, activación, `me?role=`,
códigos legacy y usuarios demo del seed). Falla con código distinto de cero si
algo no cuadra, así que sirve como puerta de despliegue.

El workflow `.github/workflows/ci.yml` levanta PostgreSQL (`pgvector`) y Redis como
servicios y ejecuta lint, build, pruebas, validación del esquema, verificación de
codificación (sin BOM), detección de deriva del OpenAPI, migraciones, seed,
importación del fixture legacy y el smoke test en cada push y pull request.

## Checklist de despliegue

1. `npm ci`
2. `npm run db:generate`
3. `npm run build`
4. `npm run lint`
5. `npm test`
6. `npm run db:migrate -w @medpal/api`
7. `npm run openapi:export` (artefacto de contrato)
8. Arrancar `node apps/api/dist/main.js` con variables de producción
9. Verificar `GET /api/v1/health/ready`
10. Si viene de legacy, importar usuarios ([import-legacy.md](import-legacy.md))
11. `node scripts/smoke.mjs`
11. Publicar el SDK interno si cambió el contrato

## Agent Gateway

```bash
npm run build -w @medpal/agent-gateway
MEDPAL_API_URL=http://localhost:4000/api/v1 \
MEDPAL_AGENT_TOKEN=<token de soporte> \
AGENT_MODE=readonly \
node apps/agent-gateway/dist/index.js
```

El gateway habla MCP por stdio. La auditoría se escribe en `AGENT_AUDIT_LOG` (por defecto `./tmp/agent-audit.jsonl`).

## Limitaciones conocidas

- La integración real con Payphone queda detrás de `PAYPHONE_BASE_URL`; el contrato de webhook ya está implementado y firmado.
- RLS de PostgreSQL está documentada en el ADR 0004 pero no activada (una sola empresa hoy).
- La recuperación de contraseña y el cambio de correo aún no tienen endpoint.
- El código de activación de cuentas profesionales solo se entrega en la
  respuesta fuera de producción (`NODE_ENV !== 'production'`): falta integrar
  el envío por correo para abrir el registro en producción.
- Las altas de secretaría y laboratorista desde administración (`newRole` /
  `requestNewRole` legacy) quedan para el módulo de equipo/admin.
- Notificaciones (email/push) y contenido editable están en el esquema, sin endpoints todavía.
