# ADR 0009 — Auth de profesionales en v1 (roles, registro y activación)

- Estado: propuesto
- Fecha: 2026-12-23

## Contexto

El primer módulo de la migración de `webmedpal` es `auth`. El panel necesita:

1. los roles `ROLE_SEC` (secretaría), `ROLE_LAB` (laboratorista) y `ROLE_INS`
   (institución), que en v1 no existían;
2. registro público de médicos e instituciones con **activación por código**
   antes de poder iniciar sesión (en legacy el alta queda pendiente hasta que
   la cuenta se activa);
3. un equivalente de `GET /api/auth/currentUser?role=...`, que el panel usa con
   el rol activo y el código `r` legacy para montar menús y redirecciones.

Reglas de negocio observadas en el legacy:

- Un médico nuevo se registra con nombre, cédula, MSP y código SENESCYT; no
  aparece en el catálogo público hasta que un administrador lo marque como
  visible (`medVisible`), pero sí puede recibir citas (`medActivo`).
- Una institución se registra con nombre comercial, razón social y RUC.
- El registro no inicia sesión: la cuenta nace pendiente y se activa con el
  código enviado por correo.
- En legacy, un intento de login con cuenta pendiente responde `400` y la UI lo
  interpreta como «activar cuenta». En v1 el código `400` ya tiene otros usos
  (validación); el login de cuenta pendiente responde `403` con un mensaje
  explícito para que el panel ofrezca reenviar el código.

## Decisión

### Roles y perfiles

- Enum `Role`: se añaden `ROLE_SEC`, `ROLE_LAB` y `ROLE_INS`. Total: 7 roles.
- Nuevos modelos `Secretary` (`secretaries`) y `LaboratoryTechnician`
  (`laboratory_technicians`): `userId` único, `nombres`, `apellidos`,
  `cedulaIdentidad?` (único por tenant), `telefono?`, soft delete.
- `Institution` recibe `userId?` único con FK `ON DELETE SET NULL`,
  `razonSocial?` y `ruc?` (único por tenant). `User` gana la relación
  `institution`.
- `Doctor` recibe `cedulaIdentidad?` (única por tenant, admite `NULL`
  repetido) y `codigoSenescyt?`.
- **No se añade** todavía la FK `Office.secretariaId` / `Office.laboratoristaId`:
  el vínculo con oficinas corresponde al módulo de equipo/admin.
- Secretaria y laboratorista no tienen registro público: sus cuentas se crean
  desde administración (se difiere `newRole`/`requestNewRole` legacy).

### Registro y activación

| Endpoint | Éxito | Notas |
|---|---|---|
| `POST /auth/register/doctor` | `201` | `RegisterDoctorDto`; el servidor fija `ROLE_MED`, crea `Doctor` con `medVisible: false` y `medActivo: true`; cuenta `PENDING`. |
| `POST /auth/register/institution` | `201` | `RegisterInstitutionDto`; el servidor fija `ROLE_INS` y crea `Institution`; cuenta `PENDING`. |
| `POST /auth/activate` | `200` | `{ token }` de un solo uso; pasa a `ACTIVE`, marca `emailVerifiedAt` y limpia el código. |
| `POST /auth/activate/resend` | `202` | `{ identifier }` login o correo; invalida el código anterior. Responde igual exista o no la cuenta (sin enumeración). |

- Ningún DTO acepta `role`: el rol y el perfil los fija el servidor.
- `User` gana `activationTokenHash?` (único) y `activationExpiresAt?`. El
  código es aleatorio de 32 bytes en base64url; en base de datos solo se guarda
  su SHA-256. TTL configurable con `AUTH_ACTIVATION_TTL` (48 h por defecto,
  `auth.activationTtl`).
- La activación usa un `updateMany` condicionado por hash, tenant, estado
  `PENDING`, `deletedAt = null` y expiración futura: dos activaciones
  simultáneas no se pisan y un código reutilizado responde `400`.
- El registro responde `{ user, activationRequired: true, activationExpiresAt,
  activationToken? }`. La activación responde `{ activated: true, user }` y no
  emite tokens: el usuario inicia sesión después.
- `activationToken` solo se incluye en la respuesta si `NODE_ENV !== 'production'`
  (no hay servicio de correo todavía). En producción nunca viaja en la API.
- Throttle: registro 5/min, activar 10/min, reenviar 5/min, login 20/min.

### Login y rol activo

- Login: cuenta `PENDING` → `403` «La cuenta está pendiente de activación.
  Revisa tu correo o solicita un nuevo código de activación.». Otros estados no
  activos → `403` genérico. Contraseña incorrecta o usuario inexistente → `401`
  genérico. El estado se comprueba **después** de validar la contraseña.
- `GET /auth/me?role=ROLE_*`: equivalente de `currentUser?role=`.
  - Sin `role`: elige por prioridad `ROLE_ADMIN`, `ROLE_SUPPORT`, `ROLE_MED`,
    `ROLE_SEC`, `ROLE_LAB`, `ROLE_INS`, `ROLE_CLI`.
  - Rol pedido no asignado → `403`; rol inexistente → `400`; `role` repetido en
    la query → `400`.
  - Respuesta = `UserSummary` + `activeRole` + `legacyRoleCode` + `tenant`.
- `toUserSummary` incluye `secretary`, `laboratoryTechnician` e `institution`
  (además de `client` y `doctor`).
- No se añade el envoltorio legacy `{ transaccion, data }` a v1: el adaptador
  del panel traduce.
- Códigos `r` legacy que devuelve `legacyRoleCode`:

| Rol v1 | `r` | Nota |
|---|---|---|
| `ROLE_MED` | 1 | |
| `ROLE_SEC` | 2 | |
| `ROLE_LAB` | 3 | |
| `ROLE_CLI` | 4 | |
| `ROLE_SUPPORT` | 5 | provisional: ocupa `adminSecretario` legacy |
| `ROLE_ADMIN` | 6 | |
| `ROLE_INS` | 7 | en legacy `r=7` se rotulaba como «médico»; el adaptador lo traduce a institución |

- El JWT de acceso añade `sid`, `lid` e `iid` (ids de secretaría, laboratorio e
  institución) además de `cid` y `did`; `jwt.strategy` consulta las relaciones
  para rellenar `AuthenticatedUser`.

### Importación y seed

- El importador acepta los 7 roles. Los perfiles `Secretary`,
  `LaboratoryTechnician` e `Institution` no se importan aún: el usuario se crea
  con su rol y se emite el warning `PROFILE_UNMAPPED` en el reporte. El fixture
  legacy no cambia.
- El seed añade usuarios demo `secretaria` (`ROLE_SEC`, perfil Sofía Rojas),
  `laboratorista` (`ROLE_LAB`, perfil Diego Salazar) e `institucion`
  (`ROLE_INS`, vinculado a «Clínica Medpal» con razón social
  `Clínica Medpal S.A.` y RUC `1790012345001`), todos con la contraseña demo.

## Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Reutilizar `ROLE_MED` para secretaría/laboratorio | Mezcla permisos y rompe la separación de pantallas del panel |
| Mantener el rol en el cuerpo del registro | Escalada de privilegios trivial; el rol lo fija el servidor |
| Activar la cuenta con el código y emitir tokens en la misma llamada | El legacy no inicia sesión al activar; el flujo queda más simple de probar y auditar |
| Envolver todas las respuestas en `{ transaccion, data }` | Contamina todo v1 por una necesidad de un solo cliente; se resuelve en el adaptador |
| Devolver `400` en login pendiente como el legacy | En v1 `400` es validación; `403` con detalle explícito es inequívoco y el panel ya mapea `403` a cuenta no activa |

## Consecuencias

- Migración aditiva `20261223120000_professional_auth`: valores nuevos de enum,
  columnas opcionales/únicas y dos tablas nuevas. No destruye datos.
- Los hashes de activación no son recuperables: si se pierde el código, se pide
  uno nuevo con `POST /auth/activate/resend`.
- Sin proveedor de correo, en producción el código de activación no tiene canal
  de entrega: **pendiente** integrar el envío antes de abrir el registro en
  producción (hoy el endpoint solo es utilizable en desarrollo/staging).
- El panel puede mapear `currentUser` a `me?role=` y `r` a `legacyRoleCode` sin
  mantener su propia tabla de roles.
- El importador conserva cuentas legacy de secretaría/laboratorio/institución
  con su rol, pero sin perfil; se completarán cuando exista el módulo de
  equipo/admin.

## Verificación

- Pruebas unitarias: `auth-roles.spec.ts` (suites `auth-roles` y `activation`) y
  los casos nuevos de `legacy-users.spec.ts`; pruebas del SDK para registro,
  activación, reenvío y `me(role)`.
- Smoke test (PostgreSQL real en CI): registro de médico pendiente, `403` en
  login pendiente, reenvío que invalida el código anterior, reenvío inexistente
  `202` sin token, activación, reutilización `400`, login, `me` por rol y por
  defecto, rol no asignado `403`, rol inexistente `400`, duplicado `409`,
  registro/activación/login/`me` de institución, y login/`me` de los tres
  usuarios demo del seed.

## Rollback

La migración es aditiva y el código anterior ignora las columnas y tablas
nuevas salvo los valores de enum. Revertir el código y dejar la migración
aplicada es seguro; si se quiere limpiar el esquema, borrar `secretaries`,
`laboratory_technicians` y las columnas nuevas de `users`, `doctors` e
`institutions`. Los valores `ROLE_SEC`, `ROLE_LAB` y `ROLE_INS` del enum no se
pueden quitar en PostgreSQL sin recrear el tipo: se dejan.
