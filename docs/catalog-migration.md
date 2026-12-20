# Catálogo: contrato legacy y huecos frente a v1

Análisis del endpoint que alimenta la pantalla de inicio de la app actual y de lo
que v1 necesita para reemplazarlo. Sustituye la suposición «falta el contrato»:
el contrato está observado, lo que falta son datos y dos decisiones.

- **Fuente**: `GET https://api.medpal.com.ec/app/api/especializacion?filterCountDoctors=true`
- **Observado**: 2026-12-14, endpoint público (sin autenticación).
- **Datos personales**: la respuesta trae nombres y teléfonos de médicos. Este
  documento solo recoge agregados y ejemplos con valores de relleno; nada de la
  respuesta se guarda en el repositorio.

## 1. Agregados observados

| Métrica | Valor |
|---|---|
| Especialidades devueltas | 10 |
| Con `especializacion_id` (hijas) | 6 |
| Especialidades padre distintas | 4 |
| Padres que **no** aparecen como elemento | 4 de 4 |
| Categorías distintas | 6 |
| Especialidades sin categoría | 2 |
| Entradas de médico | 14 |
| Médicos distintos por `id` | 12 |
| `msp` repetidos | 3 valores |
| `med_activo` / `med_visible` / ambos | 3 / 14 / 3 |
| Médicos con espacios sobrantes en `msp`, nombres o título | 5 |
| Médicos sin teléfono | 1 |

## 2. Forma real de la respuesta

```jsonc
{
  "transaccion": true,
  "data": [
    {
      "id": "uuid",
      "nombre": "Especialidad",
      "especializacion_id": "uuid-padre | null",
      "url_image": "https://…/Especialidad.jpg | null",
      "categorias": [
        { "id": "uuid", "nombre": "Categoría", "foto_nombre": "archivo.jpeg" }
      ],
      "doctores": [
        {
          "id": "uuid",
          "titulo_honorifico": "Dr. | null",
          "nombres": "…",
          "apellidos": "…",
          "msp": "…",
          "acess": "… | null",
          "declaracion_profesional": "… | null",
          "practica_desde": "ISO 8601 | null",
          "numero_telefono": "… | null",
          "med_activo": false,
          "med_visible": true,
          "cuenta_activa": true,
          "foto_nombre": "… | null",
          "registro_date": "ISO 8601",
          "created_date": "ISO 8601",
          "promociones_limite_reset": "ISO 8601 | null",
          "promociones_creadas": 0,
          "afiliacion_dias_acumulados_cuenta": 0,
          "afiliacion_inicio_date": "ISO 8601 | null",
          "afiliacion_fin_date": "ISO 8601 | null",
          "afiliacion_deshabilitada_limite": "ISO 8601 | null",
          "facturacion_activada": false,
          "receta_current_number": 1
        }
      ]
    }
  ]
}
```

Observaciones de forma:

- El sobre es `{ transaccion, data }`; v1 no lo replica (usa `{ items }` y
  paginación explícita).
- La respuesta está **anidada por especialidad**, no por categoría, aunque la
  app agrupa por categoría en pantalla.
- `especializacion_id` es el padre jerárquico. Los 4 padres no vienen como
  elemento, así que **no se puede reconstruir el árbol** con esta respuesta.
- Un médico puede repetirse en varias especialidades (correcto) y también
  dentro de la misma con otro `id` (dato duplicado).
- `foto_nombre` es un nombre de archivo, no una URL. `url_image` sí es URL
  absoluta de S3.

## 3. Mapeo a v1

| Legacy | v1 | Estado |
|---|---|---|
| `especializacion.id` | `Specialty.id` | directo (se preserva el UUID) |
| `especializacion.nombre` | `Specialty.nombre` | directo |
| `especializacion.url_image` | `Specialty.urlImage` | directo |
| `especializacion.especializacion_id` | `Specialty.parentId` | falta el nombre del padre |
| `especializacion.categorias[]` | **sin modelo** | requiere `Category` + puente |
| `doctores[].id` | `Doctor.id` | directo |
| `doctores[].nombres/apellidos` | `Doctor.nombres/apellidos` | normalizar espacios |
| `doctores[].msp` | `Doctor.msp` | normalizar espacios |
| `doctores[].acess` | `Doctor.acess` | directo |
| `doctores[].declaracion_profesional` | `Doctor.declaracionProfesional` | directo |
| `doctores[].practica_desde` | `Doctor.practicaDesde` | directo |
| `doctores[].numero_telefono` | `Doctor.numeroTelefono` | directo |
| `doctores[].med_activo` / `med_visible` | `Doctor.medActivo` / `medVisible` | cambia el significado (ver 4.2) |
| `doctores[].foto_nombre` | `Doctor.fotoNombre` | directo |
| `doctores[].registro_date` | `Doctor.createdAt` | directo |
| afiliación, `facturacion_activada`, `receta_current_number`, `promociones_*` | — | fuera de alcance |

## 4. Huecos y decisión recomendada

### 4.1 No existe el modelo de categorías

v1 tiene especialidades con jerarquía (`parentId`) pero **no** categorías. Las
categorías legacy (`Organismo`, `Niños y Adolescentes`, `Adultos Mayores`,
`Medicina General`, `Movilidad/Lesiones`, `Medicina Alternativa`) no son
jerarquía clínica: son agrupaciones de pantalla, y una especialidad puede estar
en varias.

**Decidido** en [ADR 0008](adr/0008-catalog-categories.md): `Category` +
`SpecialtyCategory`, con `GET /catalog/tree` como modelo de lectura. Queda
pendiente la aprobación para mergear; el CI ya aplica la migración y ejecuta el
seed sobre PostgreSQL real.

### 4.2 `med_activo` no significa «Disponible»

En legacy, 11 de 14 médicos tienen `med_activo = false` y `med_visible = true`,
y el catálogo **los muestra igual**.

**Decidido** (2026-12-17). El interruptor «Disponible» de la app vieja es
`medVisible`, y es el único que decide la visibilidad:

- `medVisible = true` → el médico aparece en el catálogo y en su ficha.
- `medVisible = false` → no aparece en el catálogo y su ficha responde 404.
- `medActivo` no influye en el catálogo.

Implementado en `catalogDoctorWhere()` (`doctor-visibility.ts`), con prueba
unitaria. Con los datos observados el catálogo sigue mostrando los 14 médicos,
igual que en legacy.

Queda **decidido** (2026-12-19): `medActivo` sí bloquea reservas nuevas.
Los 11 médicos con `med_activo = false` siguen visibles en el catálogo, pero:

- `POST /appointments` responde 409 «El médico no está recibiendo citas nuevas».
- La disponibilidad devuelve `acceptingAppointments: false` y días sin franjas.
- Las citas ya creadas no se modifican; cancelar y reagendar siguen permitidos.

Implementado en `doctor-acceptance.ts` y aplicado en
`SchedulingService.create()` y `getAvailability()`, con pruebas unitarias.

### 4.3 Faltan los nombres de las especialidades padre

Los 4 padres solo aparecen como `especializacion_id` en sus hijas. Sin su
nombre no se puede pintar la agrupación.

**Recomendación**: pedirlos en la entrega B de
[legacy-export-request.md](legacy-export-request.md). Mientras llegan, importar
las hijas con `parentId = null` y rellenarlo después (operación idempotente).

### 4.4 Duplicados por `msp`

3 valores de `msp` se repiten y hay 14 entradas para 12 médicos distintos. No
se puede deduplicar por `msp` sin decidir cuál es la ficha buena.

**Recomendación**: importar por `id` (fuente de verdad), reportar `msp`
repetido como **aviso** y no fusionar automáticamente. La fusión es una
decisión de negocio con historia clínica de por medio.

### 4.5 Datos sucios

5 médicos traen espacios o tabuladores al inicio o al final (`"\t1007-…"`,
`"Dr. "`). Si se copian tal cual, rompen búsquedas y comparaciones.

**Recomendación**: normalizar (recortar y colapsar espacios) en el importador,
igual que ya hace el de usuarios. No confiar en que el origen venga limpio.

### 4.6 Sin categoría

2 especialidades no tienen ninguna categoría. La pantalla debe tolerar 0
categorías sin dejar la especialidad fuera del listado.

### 4.7 Los UUID legacy no son versión 4

Los identificadores del sistema anterior tienen la forma
`00000000-0000-0000-0000-000000004b2b`: son UUID válidos, pero con versión `0`.
Los endpoints de v1 validaban versión 4, así que **habrían respondido 400** a
cualquier especialidad o médico importado.

**Resuelto**: la validación exige UUID válido pero ya no una versión concreta.

## 5. Endpoint de v1

El listado plano actual (`GET /catalog/specialties`) se queda para
administración. Para la pantalla de inicio se añade un modelo de lectura que
evita que la app haga N+1 (implementado en la rama `feat/catalog-categories`):

```
GET /catalog/tree
{
  "categories": [
    {
      "id": "…", "nombre": "…", "fotoNombre": "…",
      "specialties": [
        { "id": "…", "nombre": "…", "urlImage": "…", "doctorsCount": 3 }
      ]
    }
  ],
  "uncategorized": [ { "id": "…", "nombre": "…", "doctorsCount": 0 } ]
}
```

- `uncategorized` cubre las especialidades sin categoría.
- Respuesta pública y cacheable (`Cache-Control` + `ETag`): cambia poco y la
  piden todos los usuarios al abrir la app.
- Los médicos se piden aparte con `GET /catalog/doctors?specialtyId=…`, que ya
  existe y está paginado.

## 6. Plan por fases

1. Pedir la entrega B (tablas planas de catálogo) al equipo legacy.
2. ✅ Esquema `Category` + `SpecialtyCategory`
   ([ADR 0008](adr/0008-catalog-categories.md)), mergeado.
3. Migración y `db:import:legacy-catalog` con simulación, reporte y
   normalización, reutilizando el patrón del importador de usuarios.
4. ✅ `GET /catalog/tree` (falta activar el flag en la app al migrar `catalog`).
5. ✅ Visibilidad del catálogo: solo `medVisible` («Disponible») (4.2).

La entrega de datos legacy (usuarios y catálogo) pasa al **final** (decisión del
2026-12-17): muchos usuarios del sistema anterior ya no usan la plataforma y no
bloquea el arranque. Hasta entonces, médicos y especialidades se cargan con el
seed o por administración, y el importador queda listo para cuando haga falta.

## 7. Fuera de alcance

Oficinas, horarios, servicios, promociones y afiliación tienen su propio
contrato pendiente y se migran en la fase de agenda y dinero. No se crean
columnas «por si acaso»: cada una entra cuando se importa su dato.

## Reproducir el análisis

```powershell
$r = Invoke-RestMethod 'https://api.medpal.com.ec/app/api/especializacion?filterCountDoctors=true'
"especialidades: $(@($r.data).Count)"
"entradas de médico: $(@($r.data.doctores).Count)"
"activos y visibles: $(@($r.data.doctores | Where-Object { $_.med_activo -and $_.med_visible }).Count)"
```

No guardar la respuesta en el repositorio: contiene datos personales de médicos.
