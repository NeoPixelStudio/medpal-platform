# Solicitud de export del sistema anterior

Documento para el equipo que mantiene el backend Spring (`api.medpal.com.ec`).
Su objetivo es que nos entreguen los datos una sola vez, en un formato acordado,
para poblar la plataforma v1 sin perder cuentas ni catálogo.

No incluye contraseñas en texto plano, ni pide acceso a la base de datos: solo
archivos de export.

## 1. Qué necesitamos y en qué orden

| Entrega | Contenido | Bloquea |
|---|---|---|
| **A. Usuarios** | `usuario`, `cliente`, `doctor` y saldo de créditos | Activar `auth` en v1 |
| **B. Catálogo** | `especializacion`, `categoria`, `especializacion_categoria` y los nombres de las especialidades padre | Pantalla de inicio y búsqueda |
| C. Operación | oficinas, horarios, servicios, citas y pagos | Fase 2 |

Empezamos por **A**. La B se puede entregar en paralelo; C queda para después.

## 2. Entrega A — usuarios

Un único archivo JSON, en UTF-8 **sin BOM**, con esta forma:

```jsonc
{
  "source": "medpal-legacy",
  "exportedAt": "2026-12-14T00:00:00.000Z",
  "tenant": "medpal",
  "users": [
    {
      "id": "00000000-0000-0000-0000-000000000001",
      "login": "1710034065",
      "email": "persona@example.com",
      "passwordHash": "$2a$10$…",
      "roles": ["ROLE_CLI"],
      "status": "ACTIVE",
      "cuentaActiva": true,
      "createdAt": "2021-03-04T05:00:00.000Z",
      "lastLoginAt": "2026-11-30T18:22:10.000Z",
      "emailVerifiedAt": "2021-03-05T09:00:00.000Z",
      "cliente": {
        "id": "00000000-0000-0000-0000-000000000002",
        "cedula": "1710034065",
        "nombres": "Nombre",
        "apellidos": "Apellido",
        "fechaNacimiento": "1990-01-31T00:00:00.000Z",
        "sexo": "F",
        "telefono": "022345678",
        "celular": "0991234567",
        "direccion": "Calle 123",
        "ciudad": "Quito",
        "pais": "Ecuador",
        "descuento": 0,
        "perfilValido": true,
        "primerLogin": false,
        "primeraCompra": true,
        "totalCreditos": 6,
        "createdAt": "2021-03-04T05:00:00.000Z"
      },
      "doctor": {
        "id": "00000000-0000-0000-0000-000000000003",
        "nombres": "Nombre",
        "apellidos": "Apellido",
        "msp": "1007-2016-1748106",
        "acess": null,
        "declaracionProfesional": "Texto libre",
        "practicaDesde": "2016-10-16T00:00:00.000Z",
        "numeroTelefono": "0995957684",
        "medActivo": true,
        "medVisible": true,
        "createdAt": "2022-06-01T05:00:00.000Z"
      }
    }
  ]
}
```

### Reglas de la entrega

1. **Contraseñas**: solo el hash bcrypt tal como está almacenado (`$2a$`, `$2b$`
   o `$2y$`), incluido el prefijo `{bcrypt}` si lo usan. **Nunca** texto plano ni
   contraseñas temporales inventadas por nosotros.
2. **Identificadores**: el UUID real de `usuario`, `cliente` y `doctor`. Los
   preservamos para enlazar después citas, pagos y recetas.
3. **Roles**: los valores tal cual están en la tabla de authorities. Los roles
   conocidos son `ROLE_CLI`, `ROLE_MED`, `ROLE_ADMIN`, `ROLE_SUPPORT`,
   `ROLE_SEC`, `ROLE_LAB` y `ROLE_INS`; si aparece otro, el registro se rechaza
   en lugar de adivinar permisos.
4. **Fechas**: ISO 8601 en UTC (`2021-03-04T05:00:00.000Z`). Si vienen en hora
   local de Ecuador, avisar: las convertimos nosotros, pero hay que saberlo.
5. **Créditos**: `totalCreditos` del paciente como número con dos decimales y
   punto decimal. Es el saldo actual, no el histórico de movimientos.
6. **Nulos**: `null` cuando el dato no existe. No usar cadenas vacías para
   fechas ni para números.
7. **Un archivo por empresa (`empresa`)**. Si en producción hay más de una,
   necesitamos un archivo por cada una y el nombre de cada empresa.

### Lo que no debe incluir

- Contraseñas en texto plano, tokens, preguntas de seguridad.
- Documentos adjuntos, fotos o recetas (se migran después, con otro canal).
- Datos de tarjetas o información de pago sensible.

## 3. Entrega B — catálogo

Además del listado de especialidades con sus doctores, necesitamos cuatro
tablas planas (no la respuesta anidada del API):

| Tabla | Campos |
|---|---|
| `especializacion` | `id`, `nombre`, `especializacion_id` (padre), `url_image`, `created_date` |
| `categoria` | `id`, `nombre`, `foto_nombre` |
| `especializacion_categoria` | `especializacion_id`, `categoria_id` |
| `doctor_especializacion` | `doctor_id`, `especializacion_id` |

Motivo: el endpoint público devuelve 6 especialidades colgando de 4 padres que
**no aparecen** en la respuesta, así que no podemos reconstruir el árbol. Con
las tablas planas sí. El detalle está en [catalog-migration.md](catalog-migration.md).

## 4. Preguntas que necesitamos responder antes de importar

1. ¿Las contraseñas están en BCrypt y el hash es exportable? ¿Qué prefijo usan?
2. ¿Cuántas `empresa` existen en producción? ¿Cuál es la real?
3. ¿El login visible seguirá siendo la cédula, o la gente entra con usuario?
4. ¿Hay usuarios con el mismo correo o la misma cédula repetidos? Si los hay,
   ¿cuál es el criterio para quedarse con uno?

## 5. Cómo entregar el archivo

- Fuera del repositorio y de cualquier carpeta sincronizada a la nube.
- Cifrado (por ejemplo, `age` o `7z` con contraseña) y la clave por un canal
  distinto al del archivo.
- Avisar cuando esté listo y borrarlo de nuestros equipos al terminar.
- Los reportes de la importación **no** contienen nombres, correos, cédulas ni
  hashes: solo el índice de la fila y una huella del login.

## 6. Cómo verificamos que llegó bien

1. `npm run db:import:legacy -- --file <ruta>` en simulación: el reporte debe
   salir sin `INVALID_*` ni `UNKNOWN_ROLE`.
2. Importación de 20 registros, inicio de sesión con una cuenta real y
   comprobación de rol, nombre y saldo contra el sistema anterior.
3. Importación completa y conciliación de totales: número de usuarios por rol y
   suma de créditos, ambos lados.

Cualquier diferencia se devuelve con la huella del login para que puedan
identificar la fila sin que circule el dato personal.
