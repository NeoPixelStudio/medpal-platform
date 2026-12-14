# Arquitectura Medpal Platform

> Documento vivo. Las decisiones se registran en `docs/adr/`.

## 1. Contexto

Medpal es una plataforma de salud que conecta pacientes con médicos e instituciones. El cliente actual es una app Ionic/Angular/Capacitor con más de 80 rutas REST observadas. El backend original no está en el repositorio, pero sigue en funcionamiento y se usa como **oráculo de contrato** y fuente de datos públicos.

Esta plataforma es una versión alterna: se permite cambiar el frontend y reemplazar el contrato. El objetivo es construir una base nueva, segura, eficiente y preparada para que agentes de IA puedan operar y evolucionar el producto.

## 2. Visión

> API-first, modular, observable y agent-ready.

Superficies:

- App paciente (Ionic/Angular) actualizada.
- Portal médico y admin/backoffice.
- Agent Gateway (MCP) para agentes de soporte y operación.
- Repositorio preparado para agentes de desarrollo.

## 3. Principios

| Principio | Decisión |
|---|---|
| Eficiencia | Monolito modular; microservicios solo cuando una frontera lo exija. |
| Seguridad | OIDC/OAuth2, RBAC/ABAC, aislamiento por tenant, cifrado de datos de salud, auditoría. |
| Futuro | API versionada, OpenAPI, SDK tipado, eventos de dominio, feature flags. |
| Agent-ready | Tools con scopes, riesgo, idempotencia, aprobación humana y auditoría. |
| Observabilidad | OpenTelemetry, logs estructurados, trazas, métricas, SLOs. |
| Evolución | Contratos estables, migraciones versionadas, ADRs, entornos efímeros. |

## 4. Arquitectura de alto nivel

```
Clientes
  App paciente (Ionic) · Portal médico · Admin · Consola de soporte
  Agentes de soporte (MCP) · Agentes de desarrollo (CI)
        │
        ▼
Edge
  Cloudflare / Traefik · WAF · rate limit · TLS · CORS
        │
        ▼
API v1 (NestJS, monolito modular)
  Auth · Tenants · Users · Clients · Doctors · Institutions · Offices
  Catalog · Scheduling · Payments · Credits · Notifications · Content
  Support · Admin
        │
        ├── Agent Gateway (MCP)
        │     Tool Registry · Policy Engine · Approvals · Audit · RAG
        │
        ▼
Datos e integraciones
  PostgreSQL (+ PostGIS + pgvector) · Redis/BullMQ · S3/R2
  Payphone · Email · Push · Maps · LLM
```

## 5. Módulos de dominio

| Módulo | Responsabilidad | Datos |
|---|---|---|
| `auth` | Login, registro, refresh, logout, sesiones, roles | User, RefreshToken |
| `tenants` | Empresa, configuración, zona horaria, moneda | Tenant |
| `users` | Identidad, roles, estado, consentimientos | User, Consent |
| `clients` | Paciente, perfil, seguros, preferencias | Client, Insurance |
| `doctors` | Perfil profesional, MSP/ACESS, Payphone | Doctor |
| `institutions` | Instituciones y relación con clientes | Institution |
| `offices` | Oficinas, dirección, geo, costos, afiliación | Office |
| `catalog` | Especialidades, servicios, promociones, países, seguros | Specialty, Service, Promotion |
| `scheduling` | Horarios, disponibilidad, citas, cancelación, reagendamiento | Schedule, Appointment |
| `payments` | Intenciones, webhooks, conciliación, reembolsos | Payment |
| `credits` | Saldo, ledger, compras, transferencias, referidos | CreditAccount, CreditLedger |
| `notifications` | Email, push, preferencias, recordatorios | Notification, PushToken |
| `content` | Noticias, blogs, sitios, términos | News, Blog, Term |
| `support` | Sugerencias, tickets, conversaciones | Ticket, Conversation |
| `admin` | Operación del catálogo y configuración | — |
| `agent` | Gateway MCP, política, auditoría, RAG | AgentToken, ToolCall, Approval |

## 6. Reglas de negocio críticas

### 6.1 Citas

- Estados internos: `PENDING_PAYMENT`, `APPROVED`, `CANCELLED`, `REJECTED`, `ATTENDED`, `NO_SHOW`, `EXPIRED`.
- La app legacy solo entiende `APROBADO`, `CANCELADO`, `RECHAZADO`; la API v1 puede exponer ambos.
- Reserva transaccional con bloqueo de la franja. Sin doble reserva.
- Cancelación y reagendamiento con política explícita y límite configurable por tenant.
- Historial de estados y auditoría.

### 6.2 Créditos

- `credit_ledger` inmutable; `credit_accounts.balance` es una proyección.
- Operaciones: compra, referido, transferencia, uso, reverso, ajuste.
- Sin saldos negativos. Transferencias y usos idempotentes.
- El valor del crédito y el descuento de afiliado viven en `tenants`.

### 6.3 Pagos

- Intención de pago persistida antes de abrir el proveedor.
- Confirmación por webhook firmado o consulta al proveedor; nunca solo por retorno del navegador.
- `provider_transaction_id` e `idempotency_key` únicos.
- Reembolsos y reversos atómicos con la cancelación.

## 7. Multi-tenant

- `tenant_id` en todas las tablas de negocio.
- Resolución por header `x-tenant-id`, subdominio o claim del token.
- Filtro obligatorio en repositorios.
- RLS de PostgreSQL como defensa en profundidad si habrá más de una empresa.

## 8. Seguridad

- OIDC/OAuth2; MFA para admin; tokens cortos + refresh rotativo.
- RBAC + ABAC; autorización por recurso.
- Cifrado en reposo y a nivel de campo para datos de salud.
- Rate limit por token, IP y tenant.
- Auditoría inmutable (`audit_log`).
- Consentimiento, exportación y eliminación de datos.
- Secretos en Vault/Secrets Manager; SBOM e imágenes firmadas.
- LLM: DPA, redacción de PII y opción self-hosted/Azure OpenAI.

## 9. Agent Gateway

Un servidor MCP expone tools de negocio. Cada tool declara scopes, riesgo, idempotencia y si requiere aprobación.

Flujo:

```
Agente → Auth de agente → Policy Engine → Tool Registry → API v1
                                      → Audit / trazas / métricas / coste
```

Reglas:

- `AGENT_MODE=readonly` por defecto.
- Tools de escritura solo con scopes y aprobación humana.
- Redacción de PII antes del LLM.
- Contenido recuperado (RAG) tratado como no confiable.
- Evaluaciones en CI para evitar regresiones.

## 10. Eficiencia

- Monolito modular y transacciones locales.
- Redis para catálogo, sesiones y rate limit.
- BullMQ para correo, push, recordatorios y webhooks.
- Índices y paginación desde el día uno.
- CDN para imágenes; S3/R2 con URLs firmadas.
- PgBouncer y réplicas de lectura cuando haga falta.
- OpenTelemetry + Sentry + dashboards + alertas.

## 11. API

- REST + OpenAPI 3.1, prefijo `/api/v1`.
- Errores RFC 7807 (`application/problem+json`).
- Paginación por cursor para listas grandes; offset para admin.
- `Idempotency-Key` en reservas, pagos y transferencias.
- ETags para catálogo.
- Webhooks firmados.
- SDK TypeScript generado.

## 12. Testing

| Nivel | Herramienta |
|---|---|
| Unitario | Jest / Vitest |
| Integración | Testcontainers (Postgres + Redis) |
| Contrato | OpenAPI diff + SDK generation |
| E2E | Playwright |
| Carga | k6 |
| Seguridad | OWASP ZAP, dependency scan |
| Agentes | Evals de tool-calls |

## 13. Despliegue

- Docker + IaC (Terraform/Pulumi).
- Entornos dev/staging/prod; preview por PR.
- Migraciones versionadas y rollback.
- Backups y restauración probada.

## 14. Decisiones pendientes

- Proveedor de auth (Keycloak/Auth0/Cognito vs propio).
- Nube y región.
- Proveedor LLM y política de datos.
- Alcance de agentes de escritura.
- Estrategia de migración de datos privados.
