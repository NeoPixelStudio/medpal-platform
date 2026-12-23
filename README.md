# Medpal Platform

Nueva plataforma de Medpal: **API v1**, **SDK TypeScript**, **Agent Gateway (MCP)** y la documentación de arquitectura. La app Ionic/Angular existente (`appMedpal`) no se toca: se migrará por módulos contra esta API.

## Estado

Fase 1 (núcleo) y buena parte de la fase 2 (agenda y dinero) implementadas:

| Pieza | Estado |
|---|---|
| Monorepo (npm workspaces) | ✅ |
| Esquema Prisma + migración inicial | ✅ |
| API v1 (auth, catálogo, citas, créditos, pagos) | ✅ |
| OpenAPI 3.1 + SDK TypeScript | ✅ |
| Seed de catálogo y usuarios demo | ✅ |
| Importación de usuarios legacy (script + CI) | ✅ |
| Pruebas unitarias (API y SDK) | ✅ |
| Smoke test end-to-end | ✅ |
| CI (lint, build, tests, contrato, migración, smoke) | ✅ |
| Agent Gateway MCP (solo lectura) | ✅ |
| RLS y worker de colas | ⏳ pendiente |
| Migración del frontend | 🟡 base integrada |

> Verificación: `npm run lint`, `npm run build` y `npm test` pasan en los paquetes
> (67 pruebas), el esquema Prisma valida y el OpenAPI se exporta sin deriva.
> En local no hay PostgreSQL (ni Docker), así que la migración real, el seed, la
> importación del fixture y el smoke HTTP se validan en el CI de GitHub en cada
> push: [NeoPixelStudio/medpal-platform](https://github.com/NeoPixelStudio/medpal-platform/actions).

## Estructura

```
medpal-platform/
├── apps/
│   ├── api/                 # NestJS + Prisma (API /api/v1)
│   │   ├── prisma/          # esquema, migración inicial y seed
│   │   └── scripts/         # exportación de OpenAPI
│   └── agent-gateway/       # Servidor MCP (tools de lectura)
├── packages/
│   └── sdk/                 # Cliente TypeScript tipado
├── openapi/                 # openapi.json + openapi.yaml generados
├── docs/                    # arquitectura, ADRs, roadmap, API y operación
├── docker-compose.yml       # PostgreSQL (pgvector) + Redis
└── .env.example
```

## Requisitos

- Node.js >= 22 (probado con 24)
- PostgreSQL 16 con extensión `vector` (incluida en la imagen `pgvector/pgvector:pg16`)
- Redis (opcional por ahora; entra con las colas)

## Arranque rápido

¿Primera vez? Guía paso a paso (Docker Desktop + VS Code) en
[`docs/probar.md`](docs/probar.md). Atajo: `npm run demo:setup` hace los pasos
2 y 4 de una vez.

```bash
# 1. Dependencias
npm install

# 2. Base de datos (requiere Docker)
docker compose up -d postgres redis

# 3. Variables de entorno de la API
cp .env.example apps/api/.env      # en PowerShell: Copy-Item
# revisa DATABASE_URL y los secretos JWT

# 4. Esquema, migraciones y datos demo
npm run db:generate
npm run db:migrate -w @medpal/api  # aplica la migración inicial
npm run db:seed

# 5. API en modo desarrollo
npm run dev
# http://localhost:4000/api/v1
# Swagger: http://localhost:4000/api/v1/docs
```

En PowerShell, `cp` equivale a `Copy-Item`; si ya existe `apps/api/.env`, no lo sobrescribas.

### Usuarios demo (seed)

Contraseña para todos: `Medpal2026!`

| Usuario | Rol |
|---|---|
| `paciente` | paciente con 10 créditos |
| `dra.vargas`, `dr.mendoza`, `dra.ponce` | médicos con oficina y horarios |
| `admin` | administración |
| `soporte` | soporte (token para el Agent Gateway) |

## Scripts

| Comando | Descripción |
|---|---|
| `npm run dev` | API con recarga |
| `npm run dev:agent` | Agent Gateway MCP (stdio) |
| `npm run build` | Compila los tres paquetes |
| `npm run lint` | Typecheck de los tres paquetes |
| `npm test` | Pruebas unitarias (API y SDK) |
| `npm run smoke` | Smoke test contra la API en marcha |
| `npm run wait:api` | Espera a que `/health/ready` responda |
| `npm run db:generate` | Genera el cliente Prisma |
| `npm run db:migrate -w @medpal/api` | Aplica migraciones |
| `npm run db:seed` | Datos demo idempotentes |
| `npm run db:up` | Levanta PostgreSQL y Redis con Docker y espera a que estén listos |
| `npm run db:down` | Apaga los contenedores (los datos se conservan) |
| `npm run demo:setup` | `db:up` + generar Prisma + migrar + seed: deja el entorno listo |
| `npm run db:import:legacy -- --file <ruta>` | Importa usuarios legacy (simula por defecto; `--apply` escribe) |
| `npm run openapi:export` | Exporta `openapi/openapi.json` y `.yaml` (requiere build) |

## Documentación

- [Probar en tu máquina](docs/probar.md)
- [Arquitectura](docs/architecture.md)
- [API v1](docs/api-v1.md)
- [Operación](docs/operations.md)
- [Roadmap](docs/roadmap.md)
- [Migración del frontend](docs/frontend-migration.md)
- [Panel web de profesionales](docs/web-panel-migration.md)
- [Migración de `auth`](docs/auth-migration.md)
- [Importación de usuarios legacy](docs/import-legacy.md)
- [Solicitud de export al sistema anterior](docs/legacy-export-request.md)
- [Catálogo: contrato legacy y huecos](docs/catalog-migration.md)
- [ADRs](docs/adr/)

## Principios que ya están en el código

- **Multi-tenant**: `tenant_id` en todo, resolución por `x-tenant-id` (id o slug) y validación de que el token pertenece al tenant.
- **Citas sin doble reserva**: `pg_advisory_xact_lock` + índice único parcial + verificación transaccional.
- **Créditos con ledger inmutable**: saldo proyectado, movimientos inmutables y restricción `balance >= 0`.
- **Idempotencia real**: `Idempotency-Key` persistida; reintentos devuelven la misma respuesta.
- **Pagos**: intención persistida, webhook firmado con HMAC y confirmación solo por servidor.
- **Seguridad**: Argon2/bcrypt, refresh rotativo con detección de reutilización, bloqueo por tenant, errores RFC 7807 sin filtrar detalles internos.
- **Agentes**: Gateway MCP de solo lectura, con auditoría JSONL y sin datos clínicos.

## Variables de entorno

Revisa [`.env.example`](.env.example) y [`docs/operations.md`](docs/operations.md). Nunca se versionan secretos reales: `apps/api/.env` está en `.gitignore`.

## Siguientes pasos

1. Validar la integración real en un entorno con PostgreSQL (el CI ya la ejecuta en cada push) y crear los entornos de staging.
2. Activar módulos en `appMedpal` uno por uno (`docs/frontend-migration.md`); el SDK ya está integrado con el interruptor apagado.
3. Migrar `webmedpal` por módulos: el backend de auth de profesionales ya está
   en v1 (`docs/adr/0009-auth-profesionales-v1.md`); sigue el adaptador del
   panel y el catálogo en modo administración (`docs/web-panel-migration.md`).
4. Worker BullMQ para expiración de citas, correos y recordatorios.
5. Herramientas de escritura del agente con aprobación humana y RAG.
6. Pruebas de integración de concurrencia (reservas simultáneas) y del webhook firmado.
