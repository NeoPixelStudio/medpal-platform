# Panel web de profesionales (`webmedpal`)

- Estado: inventario hecho (2026-12-18); backend de auth de profesionales listo
  en v1 (2026-12-23, [ADR 0009](adr/0009-auth-profesionales-v1.md)). El código
  del panel aún no cambia.
- Alcance: qué usa el panel del backend anterior y qué falta en v1 para migrarlo.

## 1. Qué es

Aplicación **React** (Create React App 3.4, React 16, Material UI 4) con una SPA
por rol. Es el panel de trabajo de los profesionales de la salud: médicos,
secretarias, laboratoristas e instituciones, más la administración de la
plataforma y las páginas públicas.

Es un frontal **distinto** de `appMedpal` (la app de pacientes) y habla con el
mismo backend anterior (Spring).

Datos del inventario:

- **216 URLs** declaradas en `src/constants/urls.js`, en **28 dominios**
  (`auth`, `medicos`, `clientes`, `oficinas`, `citas`, `recetas`, `vademecum`,
  `institucion`, `secretaria`, `laboratorista`, `cajas`, `admin`, …).
- Además de HTTP, usa **Socket.IO** contra la misma base para notificaciones y
  cambios de estado de citas.
- Si no existe `.env.local`, apunta a **producción**
  (`https://api.medpal.com.ec/app`). Ver riesgos en la sección 7.

## 2. Roles

| Rol legacy | Quién es | En v1 |
|---|---|---|
| `ROLE_MED` | médico | ✅ existe (código `r` 1) |
| `ROLE_CLI` | paciente | ✅ existe (código `r` 4) |
| `ROLE_SEC` | secretaria | ✅ existe (código `r` 2; perfil `Secretary`) |
| `ROLE_LAB` | laboratorista | ✅ existe (código `r` 3; perfil `LaboratoryTechnician`) |
| `ROLE_INS` | institución (clínica) | ✅ existe (código `r` 7; perfil `Institution` con `userId`) |
| administración | staff de la plataforma | ✅ `ROLE_ADMIN` / `ROLE_SUPPORT` (códigos 6 / 5 provisional) |

Los roles existen en v1, con sus perfiles y en el JWT (`sid`/`lid`/`iid`). Las
pantallas y reglas propias de cada uno (cajas de secretaría, resultados de
laboratorio, asociación de oficinas a una institución) siguen pendientes y se
migran en las fases 2-4 de la sección 8. Secretaría y laboratorio no tienen
registro público: su alta se difiere al módulo de equipo/admin (las cuentas
demo `secretaria`, `laboratorista` e `institucion` están en el seed).

## 3. Pantallas por rol

Rutas tomadas de `src/routes/*.routes.js`.

| Rol | Pantallas |
|---|---|
| Médico | dashboard, pacientes, historia clínica, reservaciones, vademécum, promociones, horario de citas, servicios, oficinas, perfil, suscripción |
| Secretaría | agenda, reservaciones, pacientes atendidos, **cajas**, horario de citas, perfil |
| Laboratorista | dashboard, reservaciones, horario de citas, oficinas |
| Institución | citas, pacientes, reservaciones, promociones, horario, servicios, **profesionales**, oficinas, perfil |
| Admin | 29 secciones: roles, usuarios, clientes, médicos, promociones, secretarias, laboratoristas, especialidades, categorías, ciudades, afiliación, oficinas, horarios, reservas, transacciones, movimientos, vademécum, vacunas, exámenes, CIE-10, seguros, sitios recomendados, notificaciones, empresa, noticias, blogs, instituciones, contactos |
| Público | landing, login, registro de médicos e instituciones, activación de cuenta, recuperación de contraseña, términos, pago de reserva y de créditos |

## 4. Cómo habla con el backend (contrato legacy)

| Tema | Legacy (`webmedpal`) | v1 |
|---|---|---|
| Base | `/api/<dominio>/...` (y algunas rutas `/user/...` sin `/api`) | `/api/v1/<dominio>/...` |
| Tenant | query `?&plataforma=WEB&empresa=<uuid>` en cada llamada | header `x-tenant-id` |
| Auth | `Authorization: Bearer <token>` | igual |
| Respuesta | envuelta: `{ transaccion, data }` | recurso directo |
| Errores | sin contrato uniforme | RFC 7807 |
| Tiempo real | Socket.IO en la misma base | pendiente (colas/Redis) |

Consecuencia: el panel no puede apuntarse a v1 solo cambiando una variable de
entorno. Necesita una capa de traducción (o cambiar las 216 llamadas) y adaptar
el envoltorio `transaccion/data`.

## 5. Inventario por dominio y cobertura en v1

| Dominio legacy | Qué hace | v1 hoy |
|---|---|---|
| `auth` | login de médico, `currentUser`, activación por código, cambio de correo, reset, `validateRole`, alta/baja de roles, registro de médicos e instituciones, borrado de cuenta | **casi completo**: login, `me?role=` con `legacyRoleCode`, refresh, contraseña, registro de médico/institución, activación y reenvío (ADR 0009). Faltan recuperación de contraseña/cambio de correo y altas de secretaría/laboratorio (`newRole`) |
| `oficinas` (+ `lab`) | CRUD de oficinas, horarios por oficina, horario-reserva, asociación a institución | **parcial**: lectura pública en catálogo. Falta CRUD y horarios |
| `citas` | listar por médico y por oficina, crear/editar/eliminar, cambiar estado, marcar no disponibilidad, cancelar desde el médico, verificar pago | **parcial**: disponibilidad, reservar, cancelar, reagendar. Falta listado por oficina/médico y cambios de estado |
| `clientes` | pacientes, datos biométricos, antecedentes, formulario de contacto | ❌ |
| `medicos` | consultas, **historia clínica**, servicios, promociones, exámenes, vacunas, certificados, facturación, configuración de Payphone | **parcial**: servicios y promociones de lectura |
| `secretaria` | facturación de la secretaría | ❌ |
| `laboratorista` | gestión del laboratorista | ❌ |
| `cajas` | número de reservas y cajas por secretaría | ❌ |
| `recetas` | recetas y detalle, firma electrónica, envío por correo, descarga firmada | ❌ |
| `vademecum` | buscador y CRUD de medicamentos | ❌ |
| `cie10` / `titulos` | catálogos de diagnóstico y títulos | ❌ |
| `institucion` | perfil, asociaciones de oficinas, solicitudes, sucursales | **parcial**: lectura pública |
| `especializacion` | CRUD de especialidades y **categorías** | **parcial**: lectura (categorías ya modeladas) |
| `empresa`, `transaccion`, `seguros`, `ciudad` + afiliación | administración y catálogos de apoyo | ❌ |
| `notificacion`, `noticias`, `blogs`, `sitiosRecomendados`, `contacto` | contenido y avisos | ❌ |
| `paypal` | suscripciones del médico | ❌ |
| `pagos` (Payphone) | pago de reserva y de créditos | **sí** (sandbox) |
| `clientes/creditItem` | compra de créditos | **sí**: paquetes, saldo, transferencias |

Resumen: de 28 dominios, **4 están cubiertos o casi** (auth, catálogo,
citas/reservas, créditos y pagos) y **24 faltan o están solo en lectura**.

## 6. Los cinco huecos que más pesan

1. **Historia clínica y recetas.** Son datos clínicos sensibles: exigen
   aislamiento por tenant (RLS), auditoría de accesos y política de retención.
   Es la decisión más cara de revertir de todo el panel.
2. **Firma electrónica y facturación (SRI).** Integración con requisitos
   legales; conviene tratarla como módulo aparte, no dentro de "consultas".
3. **Secretaría y cajas.** Dinero en efectivo y reservas de mostrador: la
   conciliación no puede quedar a medias entre dos backends.
4. **Laboratorio.** Pedidos de exámenes, resultados y su relación con la
   consulta.
5. **Instituciones.** Asociación médico ↔ oficina ↔ institución con flujo de
   solicitud y aprobación (ya existe en legacy: `solicitarAsociacion…`,
   `confirmarAsociacionSolicitud`).

## 7. Riesgos y notas

- **Producción por defecto**: sin `.env.local`, el panel llama a
  `https://api.medpal.com.ec/app`. Antes de tocarlo, crear `.env.local` con una
  base local. Nunca apuntarlo a v1 sin revisar que ninguna escritura caiga en
  producción.
- **No se migran 216 endpoints uno a uno.** Se agrupan por caso de uso; muchos
  CRUD del admin (`cie10`, `titulos`, `ciudades`, `seguros`) se pueden resolver
  con un par de recursos genéricos o dejarse para el final.
- **Envoltorio `transaccion/data`**: cualquier adopción parcial necesita
  adaptador, o el panel rompe en cada pantalla.
- **Socket.IO**: sin tiempo real, las pantallas de agenda y notificaciones
  quedan desactualizadas hasta refrescar. v1 hoy no expone WebSocket.
- **El token viaja en `requestOptions` (redux)** y se envía como
  `Authorization: Bearer`. La convivencia con la sesión de `appMedpal`
  (`medpal.v1.session`) debe revisarse en la fase de auth.
- **Roles nuevos**: `ROLE_SEC`, `ROLE_LAB`, `ROLE_INS` entran con permisos
  explícitos, no reutilizando `ROLE_MED`.

## 8. Orden recomendado

1. **Auth de profesionales**: ✅ backend listo en v1 (roles nuevos, registro y
   activación de médicos e instituciones, `me?role=` con `legacyRoleCode`).
   Siguiente: adaptador del panel y pantallas de registro/activación.
2. **Catálogo en modo administración**: CRUD de especialidades, categorías,
   oficinas, horarios, servicios y promociones. Es lo que permite que el panel
   deje de escribir en legacy sin tocar datos clínicos.
3. **Agenda del profesional**: listado por médico y oficina, cambios de estado,
   no disponibilidad.
4. **Secretaría y cajas**.
5. **Historia clínica y recetas** (con RLS y auditoría; revisión profunda).
6. **Facturación/SRI y suscripciones** (integraciones externas).
7. **Contenido y notificaciones** (noticias, blogs, sitios, push, Socket.IO).

## 9. Cómo reproducir el inventario

```powershell
$p = "C:\Users\jorge\Documents\Medpal\webmedpal\src"
# endpoints declarados
(Select-String -Path "$p\constants\urls.js" -Pattern '^export const url').Count
# dominios
Select-String -Path "$p\constants\urls.js" -Pattern '/api/([a-zA-Z0-9_-]+)' -AllMatches |
  ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value } |
  Sort-Object -Unique
# pantallas por rol
Get-ChildItem "$p\routes" | ForEach-Object { $_.Name; Select-String -Path $_.FullName -Pattern 'path\s*[:=]' }
```

No guardar capturas ni respuestas con datos de pacientes: el panel maneja
historia clínica.
