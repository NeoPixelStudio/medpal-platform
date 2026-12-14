# Migración de `auth`

## Por qué es el módulo más delicado

`auth` no es una pantalla: define quién entra, qué puede ver y qué sesión
sobrevive entre arranques. Además, la app actual lee el token y el rol desde
`localStorage` en muchos puntos sueltos, y el backend nuevo tiene su propia base
de usuarios. Activar login contra v1 sin resolver la identidad deja fuera a
todos los usuarios existentes.

Este documento describe el flujo actual, el contrato v1 y las decisiones que
faltan. **No se implementa nada hasta cerrar las decisiones de la sección 5.**

## Flujo legacy (hechos)

| Operación | Endpoint | Notas |
|---|---|---|
| Login | `POST app/api/auth/loginApp?empresa=<uuid>&plataforma=movil` | Body `{ username, password, registerToken }`; `username` admite usuario o cédula. |
| Registro | `POST app/api/auth/cliente/registrar` | Body cifrado con RSA (`{ data }`). |
| Renovar | `GET app/api/auth/renewToken` | Devuelve `{ token }`; se llama al cargar home, no en un interceptor. |
| Logout | `PUT app/api/auth/logoutApp` | Body `{ registerToken, clienteId }`. |
| Usuario actual | `GET app/api/user/currentUser?role=ROLE_CLI` | Usado por perfiles. |

Respuesta de login (campos que consume la app):

```jsonc
{
  "token": "…",              // opaco, va en Authorization: Bearer
  "auth": "ROLE_CLI,ROLE_MED", // roles separados por coma
  "cliente": {
    "id": "…", "nombres": "…", "apellidos": "…",
    "primerLogin": false,
    "perfilValido": true,
    "totalCreditos": 8,
    "reservasActivas": 1,
    "reservasActivasMedico": 0,
    "nuevasTransacciones": false,
    "primeraCompra": true,
    "reservasNoAtendidas": 0
  }
}
```

Claves de sesión que usa la app hoy:

| Clave | Uso |
|---|---|
| `userDataLogin` | Token Bearer leído por `HttpService`, `utils/config.ts` y varios componentes. |
| `isLogin` | Bandera de sesión (`GlobalService.isLogin`, guard `not-logged`). |
| `user` | `{ id, nombres, apellidos }` del cliente. |
| `userRoleMed` | Presencia = médico; decide menús y flujos. |
| `userCreditos`, `reservasActivas`, … | Contadores sueltos en `GlobalService`. |

Errores que la UI interpreta: `401` con `error.mensaje`, `400` abre el diálogo
de activación de cuenta y `404` muestra "usuario no encontrado".

## Contrato v1 disponible

| Operación | Endpoint | Respuesta |
|---|---|---|
| Registro | `POST /api/v1/auth/register` | `AuthResponse` (tokens + usuario). |
| Login | `POST /api/v1/auth/login` | `AuthResponse`. `identifier` = login **o** correo. |
| Renovar | `POST /api/v1/auth/refresh` | Tokens nuevos con rotación. |
| Logout | `POST /api/v1/auth/logout` | `204`; revoca el refresh token. |
| Perfil | `GET /api/v1/auth/me` | `UserSummary` con `client`/`doctor`. |
| Contraseña | `PATCH /api/v1/auth/password` | `204`; revoca las demás sesiones. |

- `AuthResponse`: `accessToken`, `refreshToken`, `tokenType: 'Bearer'`,
  `expiresIn`, `user`.
- Roles: `ROLE_CLI`, `ROLE_MED`, `ROLE_ADMIN`, `ROLE_SUPPORT`.
- Estados: `ACTIVE`, `PENDING`, `SUSPENDED`, `DELETED`.
- Errores RFC 7807 (`problem.detail`), nunca `error.mensaje`.
- Contraseñas con `bcryptjs` (compatible con hashes `$2a$`/`$2b$` de Spring).
- Todo va con `x-tenant-id`; el SDK lo pone desde `environment.medpalApi.tenant`.

## Brechas

| Tema | Legacy | v1 | Consecuencia |
|---|---|---|---|
| Identidad | Usuarios en la base legacy | Tabla `User` nueva y vacía | Un login v1 no reconoce a los pacientes actuales. **Bloqueante.** |
| `empresa` | UUID fijo en query | `x-tenant-id` | Hay que mapear empresa → tenant; hoy solo existe `medpal`. |
| Token | Opaco + `renewToken` al abrir home | JWT corto + refresh rotativo | El refresco automático del SDK no debe convivir con la renovación legacy. |
| Rol médico | `userRoleMed` (presencia) | `user.roles` incluye `ROLE_MED` | La UI necesita el espejo de la clave mientras no se migre. |
| Contadores | `cliente.totalCreditos`, `reservasActivas`, … | `GET /credits/balance`, `GET /appointments` | O se hidratan con llamadas extra o se muestran en cero hasta migrar esos módulos. |
| Cuenta pendiente | `400` → diálogo de activación | `403` "La cuenta no está activa" | Mapear códigos en la pantalla de login. |
| Registro | RSA en el cliente | JSON plano sobre TLS | Mantener RSA solo en la rama legacy. |
| Push | `registerToken` viaja en login/logout | No contemplado | Notificaciones siguen siendo legacy hasta migrarlas. |
| `localStorage.clear()` | Se borra todo al salir | – | Debe revocarse la sesión v1 antes de limpiar, o se pierde el refresh token sin revocar. |

## Decisiones recomendadas

### 1. Identidad: importar usuarios antes de activar

**Recomendación:** importación única (script de migración) de usuarios legacy a
la tabla nueva. Ya existe el importador y su contrato de entrada:
[`import-legacy.md`](import-legacy.md).

- conservar `login`, correo, cédula, nombres, apellidos y estado;
- copiar el hash bcrypt tal cual (v1 usa `bcryptjs`, compatible);
- mapear `ROLE_CLI`/`ROLE_MED`/`ROLE_ADMIN`/`ROLE_SUPPORT`;
- crear el `ClientProfile`/`DoctorProfile` con los campos que v1 necesita.

Si el legacy no expone los hashes, la alternativa es un corte con
restablecimiento de contraseña, que es visible para el usuario y debe decidirlo
producto. No recomendado: autenticación dual (v1 contra legacy) porque perpetúa
dos fuentes de verdad y complica el refresh.

Criterio de aceptación: una muestra de cuentas reales (paciente, médico,
soporte) inicia sesión en v1 con su contraseña actual y `me()` devuelve el
mismo rol y perfil.

### 2. Sesión: dos almacenes, un solo dueño por módulo

- `userDataLogin` sigue siendo del backend legacy.
- `medpal.v1.session` es del SDK (ya implementado).
- Mientras `auth` esté en `'legacy'`, `medpal.v1.session` no se escribe.
- Al activar `auth` en `'v1'`: el login v1 escribe su sesión y **espeja** las
  claves que la UI ya lee (`isLogin`, `user`, `userRoleMed`, `userCreditos`…)
  desde `AuthResponse`. El espejo se elimina cuando las pantallas usen
  `GlobalService` hidratado desde `me()`.
- Logout v1: revocar refresh → limpiar `medpal.v1.session` → ejecutar la
  limpieza legacy existente.
- Home deja de llamar `renewToken()` cuando `auth` es `'v1'`; el SDK renueva
  solo al recibir `401`.

### 3. Errores

Traducir en un solo lugar (`mapApiErrorToMessage` ya existe) y mapear:

- `401` → credenciales incorrectas (mensaje genérico, sin enumerar cuentas),
- `403` → cuenta no activa (diálogo de activación),
- `429` → demasiados intentos.

### 4. Registro

En la rama v1, enviar `RegisterInput` plano (el TLS ya protege el tránsito) y
mantener `encriptarRsa` únicamente en la rama legacy. No se envían escrituras a
los dos backends.

### 5. Notificaciones

Fuera del alcance de la primera fase. `registerToken` no viaja en v1; las
notificaciones push siguen operando contra legacy hasta que exista su módulo.

## Plan por fases

1. **Preparación (sin cambio visible)**
   - script de importación legacy → v1 (idempotente, con reporte de conflictos);
   - `SessionService` mínimo que lea/escriba ambos almacenes según el flag;
   - pruebas de `resolveApiVersion('auth')` y del mapeo de errores.
2. **Sombra**
   - login v1 en un entorno de staging con usuarios importados; comparar
     `me()` contra `currentUser` legacy (rol, nombres, perfil);
   - no se activa en producción.
3. **Activación controlada**
   - `auth: 'v1'` en un canal interno; espejo de claves legacy;
   - monitoreo de 401/403 y de refresh fallidos.
4. **Limpieza**
   - retirar `renewToken` legacy, el espejo de claves y el RSA del registro;
   - las pantallas leen el usuario de un único servicio.

Rollback: volver `auth` a `'legacy'` y restaurar la sesión legacy; la sesión v1
queda aislada y no bloquea.

## Riesgos abiertos

- **Usuarios duplicados o inconsistentes**: el legacy puede tener varias
  `empresa`; hay que confirmar si existe más de un tenant real.
- **Login por cédula**: el placeholder dice "Usuario/Cédula"; v1 busca por
  `login` o correo. Si hay cuentas cuya cédula no es su `login`, la importación
  debe generar un `login` equivalente y decidir el identificador visible.
- **Hashes**: confirmar que Spring usa BCrypt (`$2a$`) y que se pueden exportar.
- **Contadores**: sin `credits`/`appointments` en v1, el home mostraría ceros si
  se hidrata solo con `AuthResponse`. Decidir entre llamadas extra o mantener
  los valores legacy mientras esos módulos no migren.

## Datos que hacen falta para cerrar el diseño

1. Exportación (anonimizada) de usuarios legacy: `login`, email, cédula,
   roles, estado, hash y perfil de cliente/médico.
2. Confirmación de cuántas `empresa` operan en producción.
3. Decisión de producto sobre el identificador visible (usuario, correo o
   cédula).
4. Decisión sobre hidratación de contadores durante la transición.
