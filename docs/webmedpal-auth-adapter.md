# Adaptador de auth de `webmedpal` contra la API v1

- Estado: MVP implementado (2026-12-28, pasos 0–5) en la rama
  `feat/auth-adapter-v1` de `webmedpal`; verificado con tests unitarios y build.
  Smoke contra la API local pendiente (requiere PostgreSQL/Docker).
- Alcance: módulo `auth` del panel web de profesionales (`webmedpal`): login,
  sesión/`me`, refresh, logout, registro de médico e institución, activación,
  reenvío y cambio de contraseña.
- Relacionado: [ADR 0009](adr/0009-auth-profesionales-v1.md),
  [web-panel-migration.md](web-panel-migration.md),
  [auth-migration.md](auth-migration.md).

## 1. Resumen

- El auth legacy del panel está acoplado a Redux y a 145 usos de
  `authorization: Bearer ${token}` repartidos por `src/redux/actions`; no hay
  capa HTTP central.
- Los módulos de cada rol siguen llamando al backend legacy: un JWT v1 no sirve
  contra legacy. Por eso **no se puede activar login v1 en producción todavía**.
- Se implanta un **adaptador propio con `fetch`** en `src/services/medpal/`
  (sin `@medpal/sdk` por ahora), con flag `REACT_APP_AUTH_PROVIDER=legacy|v1`
  (por defecto `legacy`) y **modo v1 aislado para local/staging** con una
  pantalla mínima de sesión (`SesionV1`).
- La sesión v1 vive en `localStorage['medpal.v1.session']` y se mapea al estado
  Redux legacy (`dataUser`, `rol_cli`, `rolActual`) para no reescribir guards,
  layouts ni rutas.

### Decisiones aprobadas

| Tema | Decisión |
|---|---|
| Transporte | Adaptador propio con `fetch`; no se adopta `@medpal/sdk` en el MVP |
| Primer alcance | Modo v1 aislado en local/staging con `SesionV1`; producción sigue en `legacy` |
| Token en Redux | Centinela truthy `"v1-session"` en `state.token` en modo v1; los tokens reales solo viven en `medpal.v1.session` |
| Guardrail de desarrollo | En `NODE_ENV === 'development'`, bloquear auth si la URL legacy o v1 apunta a producción (`api.medpal.com.ec`) |

### Por qué adaptador propio y no `@medpal/sdk`

- `webmedpal` usa CRA 3 / webpack 4; el SDK se publica en CommonJS con sintaxis
  ES2020 (`??`, `?.`) en `dist/`, que el webpack 4 no procesa dentro de
  `node_modules`.
- El SDK se consume como dependencia local `file:../medpal-platform/packages/sdk`;
  `webmedpal` no tiene CI que clone `medpal-platform` (a diferencia de
  `appMedpal`).
- El MVP solo necesita los endpoints de auth; el contrato es el mismo y se puede
  sustituir el transporte más adelante si se baja el target del SDK y se monta CI.

## 2. Diagnóstico del flujo legacy

| Pieza | Comportamiento actual |
|---|---|
| `src/constants/urls.js:8` | `base = "https://api.medpal.com.ec/app"` hardcodeada; ignora `REACT_APP_API_URL`. |
| `src/components/Login/Login.js` | Cifra `{username, password}` con RSA y despacha `loginFetch`. |
| `aLogin.js` → `loginFetch` | `POST /api/auth/medicos/login`, espera `{transaccion, token, auth, rol}`; despacha `jwt`, `rol` (roles separados por coma), `setRolActual` y llama a `currentUser`. |
| `aLogin.js` → `currentUser` / `loadProfile` | `GET /api/auth/currentUser?role=${rolActual}`; construye `dataUser.data` según `r` (1 médico, 2 secretaría, 3 laboratorista, 4 cliente, 5 adminSecretario, 6 admin, 7 institución) y redirige por rol. `loadProfile` lo llaman al montar `Layout/Medico.js`, `Layout/Secretaria.js`, `DashboardCliente.js`, `InicioUser.js`, `InstitucionPerfil.jsx`. |
| `App.js` | `rol = state.dataUser.data.r`; renderiza la SPA del rol si es truthy; al montar despacha `startValidateUserRole`, que llama a `GET /api/auth/validateRole/${rolActual}` y hace logout si `404`. |
| `redux/store.js` | Persiste `state` en `localStorage['state']`; si `estado.token` es falsy hace `localStorage.clear()` conservando solo `SHOW_TOP_MENU_KEY`. |
| `redux/reducers/rLogin.js` | Slice `dataUser` (`data.r`, `isLogin`), `token`, `rol_cli` (roles coma-separados), `rolActual`, `subscription`. |
| Logout | `cerrarsesion()` solo limpia Redux; `logout()` limpia notificaciones, despacha `cerrarsesion()` y hace `window.location.replace('/')`. Varios layouts llaman `cerrarsesion()` directo. |
| Socket | Solo `Layout/Medico.js` abre Socket.IO contra la base legacy con `authenticate {token}`. |
| Registro | `Register.jsx` multirol (`ROLE_SEC`, `ROLE_MED`, `ROLE_LAB`, `ROLE_CLI`, `ROLE_INS`), RSA + `{transaccion, mensaje}`. |
| Activación | `/activacionCuenta/:codigoActivacion` llama `POST /api/auth/activate-user-account/{codigo}`; espera `{transaccion, usuario}`. |
| Reset / cambio email | `/actualizarContrasena/:resetKey`, `/actualizarEmail/:codigo`, «Olvidé mi contraseña»: solo legacy. |
| Cambio de contraseña | `cambioPass` → `POST /api/auth/change-password` con RSA + Bearer. |

## 3. Contrato v1 consumido

Base `/api/v1`; tenant por header `x-tenant-id` (id o slug). Errores RFC 7807
(`application/problem+json`).

| Operación | Request | Respuesta / errores |
|---|---|---|
| Login | `POST /auth/login` `{identifier, password}` | `200 AuthResponse` (`accessToken`, `refreshToken`, `tokenType`, `expiresIn`, `user`). `401` credenciales genéricas; `403` cuenta `PENDING` con detalle de activación u otro estado inactivo; `400` validación; `429` throttle (20/min). |
| Perfil / rol activo | `GET /auth/me?role=ROLE_*` Bearer | `200 CurrentUser` = `UserSummary` + `activeRole` + `legacyRoleCode` + `tenant`. Sin `role` elige por prioridad ADMIN → SUPPORT → MED → SEC → LAB → INS → CLI. Rol no asignado `403`; desconocido `400`. |
| Refresh | `POST /auth/refresh` `{refreshToken}` | `200 AuthResponse` con rotación. Reutilizar un refresh rotado revoca todas las sesiones. `401` expirado; `403` cuenta inactiva. |
| Logout | `POST /auth/logout` Bearer + `{refreshToken}` | `204`. |
| Cambio de contraseña | `PATCH /auth/password` Bearer `{currentPassword, newPassword}` | `204`; `newPassword` ≥10 con letra y número; revoca todas las sesiones. |
| Registro médico | `POST /auth/register/doctor` | `201 {user, activationRequired: true, activationExpiresAt, activationToken?}`; `activationToken` solo si `NODE_ENV !== 'production'`. Body: `login` (4-40, `[a-zA-Z0-9._-]`), `email`, `password` (≥10 letra+dígito), `nombres`, `apellidos`, `cedulaIdentidad?` (10 dígitos), `telefono?`, `msp?`, `codigoSenescyt?`. |
| Registro institución | `POST /auth/register/institution` | `201` igual. Body: `login`, `email`, `password`, `nombre`, `razonSocial?`, `ruc?` (13 dígitos), `telefono?`, `direccion?`, `ciudad?`. |
| Activar cuenta | `POST /auth/activate` `{token}` | `200 {activated: true, user}` sin tokens. `400` código inválido/expirado/usado. |
| Reenviar activación | `POST /auth/activate/resend` `{identifier}` | `202 {message, activationToken?}` genérico; invalida el código anterior. |

Códigos `r` (`legacyRoleCode`): MED=1, SEC=2, LAB=3, CLI=4, SUPPORT=5
(provisional, ocupa `adminSecretario`), ADMIN=6, INS=7.

Notas:

- `me` devuelve un resumen del perfil; no trae los campos extendidos que usan las
  pantallas legacy de perfil (cédula, MSP, teléfono, dirección, etc.).
- Sin proveedor de correo en producción, `activationToken` no se expone y el
  registro público no se puede abrir en producción todavía.
- CORS: `CORS_ORIGINS` separado por comas (si está vacío, `origin: true`);
  headers permitidos `Authorization`, `Content-Type`, `x-tenant-id`,
  `Idempotency-Key`, `x-signature`.

## 4. Diseño del adaptador

### 4.1 Configuración

Variables en `.env.example`:

```env
# Base legacy (antes hardcodeada a producción)
REACT_APP_API_URL=https://api.medpal.com.ec/app

# API v1 (obligatorias solo si REACT_APP_AUTH_PROVIDER=v1)
REACT_APP_MEDPAL_V1_URL=http://localhost:4000/api/v1
REACT_APP_MEDPAL_V1_TENANT=medpal

# legacy (por defecto) | v1
REACT_APP_AUTH_PROVIDER=legacy
```

Reglas:

1. `urls.js` usa `process.env.REACT_APP_API_URL || "https://api.medpal.com.ec/app"`.
2. `REACT_APP_AUTH_PROVIDER` gobierna todo el módulo `auth` (login, sesión,
   refresh, logout, registro, activación, reenvío y cambio de contraseña), para
   no dejar cuentas creadas en un backend que no pueden iniciar sesión en el otro.
3. Si `provider=v1` y falta URL o tenant, **fail closed**: error de configuración
   y cero peticiones; nunca fallback a producción.
4. Guardrail de desarrollo: con `NODE_ENV === 'development'`, si la URL legacy o
   la v1 apuntan a `api.medpal.com.ec`, se bloquea el envío de auth y se muestra
   aviso de configuración. En build de producción no aplica.

### 4.2 Archivos

```
webmedpal/src/
  config/auth.js               # lee env, valida, expone AUTH_CONFIG
  services/medpal/
    session.js                 # medpal.v1.session (leer/guardar/limpiar)
    http.js                    # fetch v1: headers, timeout, ProblemDetails, refresh single-flight
    authClient.js              # login, me, refresh, logout, register*, activate, resend, changePassword
    mappers.js                 # CurrentUser -> dataUser legacy; errores -> mensaje UI
    index.js                   # fachada / cliente perezoso
  Views/Auth/SesionV1.js       # home mínimo del modo v1 aislado (paso posterior)
```

### 4.3 Sesión y tokens

```js
// localStorage['medpal.v1.session']
{ version: 1, accessToken, refreshToken, expiresAt, tenant }
```

- Los tokens v1 **no** se guardan en `localStorage['state']`. En modo v1,
  `state.token` vale el centinela `"v1-session"`: mantiene guards y `store.js`,
  y evita que el JWT v1 se envíe a endpoints legacy desde las 145 llamadas
  existentes.
- `store.js` conserva `medpal.v1.session` al hacer `localStorage.clear()`
  (igual que `SHOW_TOP_MENU_KEY`); el adaptador lo borra explícitamente en
  logout, refresh fallido y cambio de contraseña.
- Refresh **single-flight** por pestaña y sincronización entre pestañas
  (`storage`/locks) para no reutilizar un refresh rotado (el backend revoca
  todas las sesiones).
- Riesgo XSS asumido por `localStorage`; mitigación futura: cookie `HttpOnly` o
  BFF.

### 4.4 Flujos

- **Login v1**: `POST /auth/login` → guardar tokens → `GET /auth/me` (sin
  `role`) → mapear a Redux (`login(dataLegacy)`, `jwt("v1-session")`,
  `rol(roles.join(','))`, `setRolActual(activeRole)`) → redirigir. En modo v1
  aislado la ruta del rol renderiza `SesionV1`. El campo pasa a llamarse
  «Usuario o correo electrónico» (v1 no acepta cédula).
- **Login pendiente de activación**: `403` con detalle → estado pendiente con
  acción «Reenviar código» (`POST /auth/activate/resend`).
- **`me` / cambio de rol**: `currentUser` y `loadProfile` llaman `me(role)` y
  re-mapean `dataUser`; `rolUpdate` llama `me(rolNuevo)` y maneja `403`/`400`.
  `startValidateUserRole` valida con `me(rolActual)`; `401` tras refresh o `403`
  → logout.
- **Logout**: `cerrarSesion()` unificado: `POST /auth/logout` best-effort, limpia
  `medpal.v1.session`, limpia Redux y redirige a `/`. En legacy hace lo mismo que
  hoy.
- **Registro v1**: solo Médico e Institución. Médico:
  `usuario→login`, `cedula→cedulaIdentidad` (10 dígitos), `codigo_senescyt→codigoSenescyt`,
  `msp` aparte opcional. Institución: `username→login`, `RUC→ruc` (13 dígitos).
  Respuesta `201`: mensaje de revisar correo; si llega `activationToken` (no
  producción), enlace de prueba a `/activacionCuenta/{token}`.
- **Activación**: `POST /auth/activate {token}`; éxito sin sesión; `400` → mensaje
  y formulario de reenvío. Los flujos de reset de contraseña y cambio de email
  no tienen equivalente v1: se ocultan en modo v1.
- **Cambio de contraseña**: `PATCH /auth/password`; al `204` se limpia sesión y se
  redirige al login (el servidor revocó las sesiones).

### 4.5 Mapeo a Redux

```js
toLegacyDataUser(me) = {
  ...dataLogin,
  id: me.id,
  r: me.legacyRoleCode,
  login: me.login,
  email: me.email ?? '',
  nombres / apellidos: del perfil correspondiente (doctor, secretary,
    laboratoryTechnician, institution),
  doctor_id / secretaria_id / laboratorista_id / cliente_id,
  doctor, institucion: { ...me.institution, cuenta_aprobada: true },
  cuenta_activa: true,
  isLogin: true,
  provider: 'v1',
}
```

### 4.6 Modos de despliegue

| Modo | Flag | Uso | Comportamiento |
|---|---|---|---|
| A. Legacy | `REACT_APP_AUTH_PROVIDER=legacy` (default) | Producción hoy | Sin cambios funcionales; base legacy configurable. |
| B. v1 aislado | `REACT_APP_AUTH_PROVIDER=v1` | Local/staging | Todo auth contra v1; `App.js` renderiza `SesionV1` en vez de los layouts por rol; sin Socket.IO; los módulos legacy no se usan. |
| C. Puente legacy (futuro) | `REACT_APP_AUTH_V1_BRIDGE_LEGACY=true` (propuesta) | Migración por módulos dentro de un rol | Login dual: v1 + legacy con las mismas credenciales; token legacy en Redux y tokens v1 en el adaptador. Coste: doble login, divergencia de contraseña/estado, logout doble. |
| D. Corte por rol (recomendado a futuro) | — | Producción | Activar v1 para un rol cuando todas sus pantallas estén migradas; sin sesiones duales. |

## 5. Plan por pasos

| Paso | Contenido | Verificación | Estado |
|---|---|---|---|
| 0. Configuración | `urls.js` con `REACT_APP_API_URL`; `src/config/auth.js`; `.env.example` y README; guardrail de desarrollo | Build; tests de `config/auth`; en `provider=legacy` el login legacy sigue igual; en `provider=v1` sin URL/tenant falla cerrado | Hecho (`6627db0b`) |
| 1. Núcleo del adaptador | `session.js`, `http.js` (headers, timeout, ProblemDetails, refresh single-flight), `authClient.js`, `mappers.js`, `index.js` | Tests unitarios con `fetch` mockeado (`CI=true npm test -- --watchAll=false`) | Hecho (`6627db0b`) |
| 2. Sesión v1 en Redux | Ramas v1 en `loginFetch`, `currentUser`, `loadProfile`, `startValidateUserRole`, `cerrarSesion`; `store.js`; guard Socket; `SesionV1` y `App.js` | Smoke contra API local con usuarios demo | Hecho (`100798fa`); smoke pendiente |
| 3. Rol activo y refresco | `rolUpdate` v1; `403`/`401`; sincronización entre pestañas | Smoke multirrol y token caducado | Hecho (`059489af`); smoke pendiente |
| 4. Registro y activación | `Register.jsx` v1; `CuentaActivacion` + reenvío; ocultar recuperación | Smoke registro/activación/reenvío | Hecho (`3d95f84a`); smoke pendiente |
| 5. Contraseña y cierre | `cambioPass` v1; README/bitácora | Smoke cambio de contraseña; build final | Hecho (`27308ceb`); smoke pendiente |

`webmedpal` usa Jest de CRA en `src/**/__tests__/`; se ejecuta con
`CI=true NODE_OPTIONS=--openssl-legacy-provider npm test -- --watchAll=false`
(14 suites / 122 tests en verde) y `NODE_OPTIONS=--openssl-legacy-provider
npm run build` (solo los 5 avisos preexistentes de `useState` en `Layout/*`).
No hay script `lint` en el panel.

## 6. Riesgos y casos límite

1. **Producción por defecto**: sin `.env.local` se apunta a producción; corregir
   `urls.js` y usar el guardrail de desarrollo.
2. **Mezclar tokens**: nunca enviar el JWT v1 a legacy ni el token legacy a v1;
   claves separadas y centinela en Redux.
3. **`localStorage.clear()` de `store.js`**: preservar `medpal.v1.session` y
   limpiarla explícitamente al cerrar sesión.
4. **Rotación de refresh**: refrescos concurrentes revocan todas las sesiones;
   single-flight en pestaña y coordinación entre pestañas.
5. **Usuarios legacy sin importar / contraseñas cortas**: v1 no reconoce cuentas
   no importadas; `LoginDto` exige contraseña ≥8 y no hay reset v1 todavía.
   Bloqueo a resolver antes de abrir auth v1 en producción.
6. **Identificador**: v1 acepta login o email, no cédula; actualizar etiqueta y
   comunicar el cambio.
7. **Sin correo en producción**: registro público no utilizable hasta integrar
   envío; `activationToken` no se expone en producción.
8. **Sin reset de contraseña ni cambio de email en v1**: ocultar en modo v1 y no
   romper las rutas legacy.
9. **`me` devuelve resumen limitado**: no alimenta las pantallas legacy de
   perfil; de ahí `SesionV1` en el MVP.
10. **Layouts y Socket**: `loadProfile` y `Medico.js` llaman a legacy al montar;
    ramificar por proveedor.
11. **`ROLE_INS`**: `legacyRoleCode=7` corresponde a `/institucion/perfil`
    (aunque el legacy rotulaba 7 como «médico»).
12. **CORS/tenant**: añadir el origen del panel a `CORS_ORIGINS` en staging;
    `x-tenant-id` es slug/id v1, distinto de `REACT_APP_EMPRESA` (uuid legacy).
13. **Throttle**: login 20/min, registro 5/min, activar 10/min, reenviar 5/min;
    mensaje claro en `429`, sin reintento automático.
14. **Logout v1**: revoca el refresh token; el access token sigue válido hasta
    `expiresIn` (15 min por defecto).
15. **Build CRA 3**: el SDK en ES2020 no lo procesa webpack 4; por eso adaptador
    propio.

## 7. Fuera del MVP

- Adopción de `@medpal/sdk` en `webmedpal`.
- Login dual / puente legacy y corte por rol en producción.
- Recuperación de contraseña, cambio de email y endpoints v1 que no existan.
- Altas de secretaría, laboratorista y paciente desde el panel.
- Pantallas de perfil y dashboards por rol contra v1.
- Tiempo real (Socket.IO) contra v1.
- CI para `webmedpal` y entornos staging/producción.
