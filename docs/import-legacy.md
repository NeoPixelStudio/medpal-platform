# Importación de usuarios legacy → v1

> Estado (2026-12-17): disponible y probado en CI con datos sintéticos. La
> importación real pasa al final y no bloquea el arranque: muchos usuarios del
> sistema anterior ya no usan la plataforma, y los nuevos se dan de alta en v1.
> El contrato de entrada y los comandos de abajo siguen valiendo para cuando
> llegue el export.

## Objetivo

Poblar `users`, `clients`, `doctors` y el saldo inicial de créditos en v1 a
partir de un export del backend anterior, para poder activar `auth` sin dejar
fuera a los usuarios existentes.

Herramientas:

- `apps/api/src/import/legacy-users.ts` — mapeo y validación puros.
- `apps/api/scripts/import-legacy-users.ts` — CLI con simulación y reporte.
- `apps/api/src/import/legacy-users.spec.ts` — pruebas sin base de datos.

## Alcance

Incluido:

- usuarios (`login`, correo, hash bcrypt, roles, estado, fechas),
- perfil de paciente (`Client`) y de médico (`Doctor`),
- saldo inicial de créditos como asiento `ADJUSTMENT` en el ledger.

Fuera de alcance (se importará después, en este orden): citas, pagos y
paquetes comprados, favoritos, especialidades del paciente, notificaciones,
push tokens y documentos.

## Contrato de entrada

Un JSON con esta forma (también se acepta un arreglo directo de usuarios):

```jsonc
{
  "source": "medpal-legacy",
  "exportedAt": "2026-12-14T00:00:00.000Z",
  "tenant": "medpal",
  "users": [
    {
      "id": "00000000-0000-0000-0000-0000000f0001",
      "login": "1710000001",
      "email": "paciente@example.com",
      "passwordHash": "$2a$12$…",        // bcrypt de Spring
      "roles": "ROLE_CLI",                // o ["ROLE_CLI"]
      "status": "ACTIVE",                 // opcional
      "cuentaActiva": true,               // alternativa a status
      "createdAt": "2021-03-04T05:00:00.000Z",
      "cliente": {
        "id": "00000000-0000-0000-0000-0000000f1001",
        "cedula": "1710000001",
        "nombres": "Paciente",
        "apellidos": "Uno",
        "perfilValido": true,
        "primerLogin": false,
        "totalCreditos": 6
      }
    }
  ]
}
```

Alias aceptados (el export real puede variar): `username`/`usuario` por
`login`, `correo` por `email`, `password_hash`/`hash`/`clave` por
`passwordHash`, `auth` por `roles`, `estado` por `status`,
`cedula_identidad` por `cedula`, `total_creditos`/`creditos` por
`totalCreditos`, y `client`/`medico` por `cliente`/`doctor`. Los campos
desconocidos se ignoran.

Un ejemplo sintético (sin datos reales) está en
`apps/api/prisma/fixtures/legacy-users.sample.json`. Sus tres primeras cuentas
usan la misma contraseña demo del seed para poder probar el login en CI; la
cuarta es inválida a propósito.

## Mapeo

| Legacy | v1 |
|---|---|
| `usuario.id` | `User.id` (se preserva si es UUID) |
| `login` (o cédula si falta) | `User.login` |
| `email` | `User.email` (minúsculas; vacío → `NULL`) |
| `passwordHash` | `User.passwordHash` (se quita `{bcrypt}`) |
| `auth` / `roles` | `User.roles` (los 7 roles: `ROLE_CLI`, `ROLE_MED`, `ROLE_ADMIN`, `ROLE_SUPPORT`, `ROLE_SEC`, `ROLE_LAB`, `ROLE_INS`) |
| `cuentaActiva` / `status` | `User.status` |
| `registro_date` / `createdAt` | `User.createdAt` |
| `cliente.id` | `Client.id` (se preserva si es UUID) |
| `cliente.*` | `Client.*` (nombres, cédula, contacto, banderas) |
| `cliente.totalCreditos` | asiento `ADJUSTMENT` + saldo de `CreditAccount` |
| `doctor.*` | `Doctor.*` (msp, visibilidad, teléfono) |

Reglas deliberadas:

- **Roles estrictos**: un rol desconocido bloquea el registro. No se conceden
  permisos por aproximación. Se aceptan los 7 roles de v1; los usuarios con
  `ROLE_SEC`, `ROLE_LAB` o `ROLE_INS` se importan con su rol pero **sin perfil**
  (`Secretary`, `LaboratoryTechnician`, `Institution`) y el reporte emite el
  warning `PROFILE_UNMAPPED`. El perfil se completa cuando exista el módulo de
  equipo/admin o al registrarse en v1.
- **Sin contraseñas inventadas**: si no hay hash bcrypt válido, el registro se
  rechaza. Nunca se escribe una contraseña provisional.
- **Estado**: se usa `status` si es válido; si no, `deletedAt` → `DELETED`,
  `cuentaActiva: false` → `PENDING`, resto → `ACTIVE`.
- **UUID legacy**: se preservan los ids de usuario, cliente y médico para que
  las importaciones posteriores (citas, pagos) enlacen sin tabla de
  equivalencias. Un id con formato inválido bloquea el registro.
- **Créditos**: solo para pacientes. Se exige `>= 0` y máximo dos decimales;
  no se redondea en silencio.
- **Espacios**: nombres, identificadores y teléfonos se recortan y se colapsan
  sus espacios internos. El origen trae tabuladores y espacios sobrantes
  (`"\t1007-…"`, `"Dr. "`) que rompen búsquedas y conciliaciones. El login y el
  correo no se tocan: se validan tal como vienen.

## Idempotencia y conflictos

- La clave es `User.login` dentro del tenant. Si el usuario ya existe, se
  omite y se reporta `EXISTS`; **no se sobreescribe** nada.
- Si el correo o la cédula pertenecen a otro usuario de v1, se reporta
  `EMAIL_TAKEN` / `CEDULA_TAKEN` y se omite.
- Dentro del archivo, el primer registro gana. Los siguientes con el mismo
  login, correo o cédula se bloquean (`DUPLICATE_*`).
- Cada usuario se crea en una transacción: usuario, perfiles y saldo inicial
  son todo o nada.
- El asiento de saldo lleva `referenceType = LEGACY_IMPORT` y
  `referenceId = clientId`; un reintento no genera un segundo abono.

Volver a ejecutar el script es seguro: lo ya importado se reporta y se omite.

Como los UUID legacy se preservan, no importes el mismo export en dos tenants
de la misma base: los ids de usuario chocarían. Usa una base por entorno o un
export distinto por tenant.

## Uso

Requisitos: migraciones aplicadas, tenant creado (`db:seed` lo crea) y
`DATABASE_URL` disponible (o `apps/api/.env`).

```powershell
# 1. Ensayo: valida y detecta conflictos sin escribir
npm run db:import:legacy -- --file .\tmp\usuarios-legacy.json

# 2. Importación real
npm run db:import:legacy -- --file .\tmp\usuarios-legacy.json --apply

# 3. Prueba con los primeros 20 registros
npm run db:import:legacy -- --file .\tmp\usuarios-legacy.json --limit 20 --apply
```

Opciones: `--tenant <slug>` (por defecto `medpal`), `--report <ruta>`,
`--fail-fast`, `--debug`, `--help`. Las rutas relativas se resuelven desde el
directorio donde lanzas `npm run`.

Salida: resumen por consola y reporte JSON en
`tmp/legacy-import-report-<fecha>.json` (ignorado por git). El reporte solo
usa el índice del registro y una huella SHA-256 del login; no contiene
nombres, correos, cédulas ni hashes.

Códigos de salida: `0` sin errores, `2` terminó con registros rechazados,
`1` error fatal (archivo, tenant, conexión).

Cada registro hace una o tres consultas de conflicto, así que para volúmenes
grandes conviene ensayar con `--limit`, dividir el export o ejecutarlo en una
ventana de mantenimiento.

## Seguridad

- El export contiene datos personales y hashes: mantenerlo fuera del
  repositorio, cifrado en reposo y borrarlo al terminar.
- Nunca pegar el export ni sus registros en el chat o en la documentación.
- El script no imprime datos personales; con `--debug` puede mostrar el error
  de PostgreSQL, así que úsalo solo en local.
- Los hashes bcrypt se copian tal cual: v1 usa `bcryptjs`, compatible con
  `$2a$`/`$2b$`/`$2y$`.

## Verificación

1. `npm run lint` y `npm test -w @medpal/api`.
2. Ensayo contra staging y revisión del reporte: cero `INVALID_*` y
   `UNKNOWN_ROLE`; los `PROFILE_UNMAPPED` son esperados hasta el módulo de
   equipo/admin.
3. Importación con `--limit 20 --apply` y login de una cuenta de prueba.
4. `GET /api/v1/auth/me` devuelve el rol y el perfil esperados.
5. Comparar una muestra contra el legacy: rol, nombres, cédula y saldo.

El CI aplica el fixture (`--limit 3 --apply`) sobre PostgreSQL real y el smoke
test inicia sesión con `1710000001`, verifica el rol y comprueba que el saldo
importado sea 6. Ya está en verde, así que ese es el camino verificado que se
debe replicar en staging con el export real.

Criterio de aceptación para activar `auth`: 100 % de los usuarios activos
importados sin conflictos, y una muestra de paciente, médico y soporte inicia
sesión con su contraseña actual.

## Rollback

Los ids se preservan, así que el rollback se limita a los registros del
export. En una transacción y solo en staging:

1. borrar `credit_ledger` y `credit_accounts` de esos `clientId`,
2. borrar `clients` y `doctors` de esos `userId`/ids,
3. borrar `users` por los ids importados.

No ejecutar el rollback en producción sin respaldo y sin confirmar que esos
usuarios no generaron citas ni pagos después de la importación.

## Datos que faltan para el export real

1. Export anonimizado o cifrado con los campos del contrato.
2. Confirmar que Spring usa BCrypt y que el hash se puede exportar.
3. Confirmar si hay más de una `empresa` (tenant) en producción.
4. Decidir si el login visible seguirá siendo la cédula.
