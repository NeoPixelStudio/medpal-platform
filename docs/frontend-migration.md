# Migración del frontend

## Objetivo

Pasar la app `appMedpal` de la API heredada a `/api/v1` sin reescribirla de golpe.

## Estado

Integración base lista en `appMedpal`:

- `@medpal/sdk` instalado como dependencia local
  (`file:../medpal-platform/packages/sdk`), compilado a `ES2020`.
- `src/environments/environment.model.ts` define `AppEnvironment`,
  `MedpalApiSettings`, `ApiModule` y `ApiVersion`.
- `environment.ts` y `environment.prod.ts` exponen `medpalApi` con todos los
  módulos en `'legacy'` y `enabled: false`.
- `src/app/services/api/api-version.ts` resuelve el flag y traduce errores.
- `src/app/services/api/medpal-api.service.ts` es la fachada Angular del SDK:
  sesión v1 aislada, refresh, métricas de auth, catálogo, agenda, créditos y
  pagos, siempre devolviendo `Promise`.
- `MedpalApiService` está registrado en `AppModule`, así que el build verifica
  el contrato del SDK.

Ningún flujo de la app usa todavía v1: el interruptor está apagado.

## Requisito al clonar

El SDK se enlaza desde `../medpal-platform/packages/sdk` y su `dist` no se
versiona. Antes de compilar `appMedpal`:

```powershell
cd ..\medpal-platform
npm run build -w @medpal/sdk
cd ..\appMedpal
npm install
```

En `angular.json` el SDK está en `allowedCommonJsDependencies`: hoy se publica
en CommonJS para que también lo consuma Node, y Angular lo empaqueta sin avisar.

## Cómo activar un módulo

1. Editar `src/environments/environment.ts` (o `.prod.ts`):

   ```ts
   medpalApi: {
     enabled: true,
     baseUrl: 'https://api.medpal.com.ec/api/v1',
     tenant: 'medpal',
     modules: {
       // ...
       catalog: 'v1',
     },
   }
   ```

2. En el servicio legacy del módulo, inyectar `MedpalApiService` y elegir rama:

   ```ts
   if (this.medpalApi.isV1('catalog')) {
     return from(this.medpalApi.listSpecialties()).pipe(/* mapear */);
   }
   return this.legacyRequest();
   ```

3. Verificar que las lecturas devuelvan lo mismo y que las escrituras vayan a
   un solo backend.

Reglas:

- `enabled: false` manda sobre todo: aunque un módulo diga `'v1'`, se usa legacy.
- Las escrituras nunca se envían a los dos backends a la vez.
- La sesión v1 vive en `medpal.v1.session`; no se mezcla con `userDataLogin`.

## Orden de migración

1. `auth` — ver [`auth-migration.md`](auth-migration.md). Bloqueado hasta
   importar los usuarios legacy: v1 no reconoce las cuentas actuales.
2. `catalog` — `especializacion` legacy devuelve categorías y doctores
   anidados; v1 aún no cubre ese contrato, hace falta extenderlo.
3. `appointments`
4. `credits`
5. `payments`
6. `content`

## Deuda a eliminar

- Cifrado RSA en registro/cambio de contraseña.
- Hosts Heroku.
- `headersWithToken` defectuoso.
- Respuestas `any`.

## Pruebas

- `api-version.spec.ts`: resolución de flags y traducción de errores.
- `medpal-api.service.spec.ts`: sesión v1 aislada e independiente del legacy.
- Contract tests contra OpenAPI.
- E2E de login, catálogo, reserva y cancelación.
- Pruebas de regresión visual en pantallas clave.
