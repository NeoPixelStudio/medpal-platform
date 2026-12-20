# API v1

- Base: `/api/v1`
- Documento: [`openapi/openapi.yaml`](../openapi/openapi.yaml) (generado con `npm run openapi:export`)
- Swagger en desarrollo: `http://localhost:4000/api/v1/docs`

## Convenciones

| Tema | Regla |
|---|---|
| Tenant | Header `x-tenant-id` con id UUID o slug (`medpal`). Sin header se usa el tenant por defecto. |
| Auth | `Authorization: Bearer <accessToken>`. Refresh con rotación en `POST /auth/refresh`. |
| Errores | RFC 7807: `application/problem+json` con `type`, `title`, `status`, `detail`, `instance`, `requestId`. |
| Dinero | Números en USD con 2 decimales en las respuestas. En base de datos son `Decimal(12,2)`. |
| Créditos | Unidades de crédito (no dólares). `creditsValue` del tenant define el valor por crédito (por defecto 4). |
| Fechas | Instantes ISO 8601 en UTC para citas; fechas locales `YYYY-MM-DD` para rangos de disponibilidad. |
| Zona horaria | La del tenant (`America/Guayaquil` por defecto). Los horarios de oficina se leen como hora local. |
| Idempotencia | `Idempotency-Key` en reservas y transferencias. Reintento con mismo cuerpo devuelve la misma respuesta; con cuerpo distinto responde 409. |
| Paginación | `page` + `pageSize` (máx. 100), respuesta `{ items, meta: { total, page, pageSize, totalPages } }`. |

## Endpoints

### Meta y salud

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| GET | `/` | — | Servicio, versión y tenant resuelto |
| GET | `/health` | — | Liveness |
| GET | `/health/ready` | — | Readiness (consulta la base de datos) |

### Auth

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| POST | `/auth/register` | — | Registro de paciente + cuenta de créditos |
| POST | `/auth/login` | — | Login por `login` o correo |
| POST | `/auth/refresh` | — | Renueva tokens (rotación y detección de reúso) |
| POST | `/auth/logout` | Bearer | Revoca el refresh token |
| GET | `/auth/me` | Bearer | Perfil y tenant |
| PATCH | `/auth/password` | Bearer | Cambia contraseña y revoca sesiones |

### Catálogo (público)

| Método | Ruta | Parámetros |
|---|---|---|
| GET | `/catalog/tree` | — |
| GET | `/catalog/specialties` | `q` |
| GET | `/catalog/specialties/{id}` | — |
| GET | `/catalog/doctors` | `specialtyId`, `city`, `q`, `page`, `pageSize` |
| GET | `/catalog/doctors/{id}` | — |
| GET | `/catalog/institutions` | `city`, `q`, `page`, `pageSize` |
| GET | `/catalog/institutions/{id}` | — |
| GET | `/catalog/offices` | `doctorId`, `institutionId`, `specialtyId`, `city`, `page`, `pageSize` |
| GET | `/catalog/offices/{id}` | — |
| GET | `/catalog/services` | `doctorId`, `q`, `page`, `pageSize` |
| GET | `/catalog/promotions` | `specialtyId`, `doctorId` |

### Citas

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| GET | `/appointments/availability/{officeId}` | — | Franjas por rango local (`from`, `to`, máx. 31 días) |
| POST | `/appointments` | Paciente | Reserva con bloqueo de franja (`Idempotency-Key` opcional) |
| GET | `/appointments` | Bearer | Mis citas (`status`, `from`, `to`, `page`, `pageSize`) |
| GET | `/appointments/{id}` | Dueño/médico/staff | Detalle |
| POST | `/appointments/{id}/cancel` | Dueño/médico/staff | Cancelación con devolución de créditos |
| POST | `/appointments/{id}/reschedule` | Dueño/médico/staff | Reagendamiento (límite por tenant) |

Estados: `PENDING_PAYMENT → APPROVED | EXPIRED`, `APPROVED → CANCELLED | ATTENDED | NO_SHOW`, `PENDING_PAYMENT → CANCELLED`.

`Doctor.medActivo` bloquea reservas nuevas (decisión 2026-12-19). Si está apagado:

- `POST /appointments` responde `409` con «El médico no está recibiendo citas nuevas».
- `GET /appointments/availability/{officeId}` responde `acceptingAppointments: false` y días sin franjas.
- El catálogo no cambia: sigue mostrando al médico si `medVisible = true`.
- Las citas existentes se conservan; cancelar y reagendar siguen permitidos.

Reglas por defecto del tenant (configurables en `tenants.settings`):

| Clave | Valor | Significado |
|---|---|---|
| `maxReschedules` | 1 | Reagendamientos por cita |
| `cancellationWindowHours` | 2 | Antelación mínima del paciente |
| `minLeadMinutes` | 30 | Antelación mínima para reservar |
| `paymentDeadlineHours` | 20 | Plazo de pago de una cita pendiente |
| `creditValue` | 4 | USD por crédito |
| `affiliateDiscountPercent` | 0 | Descuento por afiliación |

### Créditos

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| GET | `/credits/packages` | — | Paquetes disponibles |
| GET | `/credits/balance` | Paciente | Saldo y número de movimientos |
| GET | `/credits/ledger` | Paciente | Movimientos (`type`, paginado) |
| POST | `/credits/transfers` | Paciente | Transferencia por correo o cédula (`Idempotency-Key`) |

### Pagos

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| POST | `/payments/appointments/{id}/intent` | Paciente | Crea o reutiliza la intención de pago |
| POST | `/payments/credit-packages/{id}/intent` | Paciente | Compra de paquete de créditos |
| GET | `/payments/{id}` | Paciente | Estado del pago |
| POST | `/payments/webhook/payphone` | Firma HMAC | Evento del proveedor |

El webhook exige `x-signature` = HMAC-SHA256 del cuerpo crudo con `PAYPHONE_WEBHOOK_SECRET`. Si el secreto no está configurado, solo se acepta en desarrollo (con aviso en el log); en producción se rechaza.

## Ejemplos

```bash
# Login
curl -s -X POST http://localhost:4000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -H "x-tenant-id: medpal" \
  -d '{"identifier":"paciente","password":"Medpal2026!"}'

# Disponibilidad (semana del 15 de diciembre de 2026)
curl -s "http://localhost:4000/api/v1/appointments/availability/<officeId>?from=2026-12-15&to=2026-12-21" \
  -H "x-tenant-id: medpal"

# Reserva idempotente
curl -s -X POST http://localhost:4000/api/v1/appointments \
  -H "Authorization: Bearer <token>" \
  -H "x-tenant-id: medpal" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 7c1f-reserva-001" \
  -d '{"officeId":"<officeId>","startAt":"2026-12-16T14:00:00.000Z","useCredits":true}'
```

## Errores de ejemplo

```json
{
  "type": "https://errors.medpal.ec/conflicto",
  "title": "Conflicto",
  "status": 409,
  "detail": "La franja ya está reservada",
  "instance": "/api/v1/appointments",
  "requestId": "0f0f0f0f-...",
  "tenantId": "00000000-0000-0000-0000-000000000001"
}
```
