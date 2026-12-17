# ADR 0008 — Categorías de catálogo separadas del árbol de especialidades

- Estado: propuesto
- Fecha: 2026-12-14

## Contexto

La pantalla de inicio de la app actual agrupa las especialidades en categorías:
`Medicina General`, `Niños y Adolescentes`, `Organismo`, `Adultos Mayores`,
`Movilidad/Lesiones`, `Medicina Alternativa`. Los datos están observados y
documentados en [catalog-migration.md](../catalog-migration.md).

En v1, `Specialty` ya tiene jerarquía (`parentId`), y esa jerarquía significa
otra cosa: `Cirugía` agrupa a `Cirugía`, `Hematología`, `Ortopedia` y
`Traumatología` como subespecialidades clínicas.

Los dos ejes son distintos y se cruzan:

- una especialidad puede pertenecer a **varias** categorías (`Infectología` está
  en `Adultos Mayores` y en `Niños y Adolescentes`);
- una categoría agrupa especialidades que no comparten padre;
- dos especialidades sin categoría existen hoy y deben seguir visibles.

Forzar las categorías dentro de `Specialty.parentId` impediría la pertenencia
múltiple y mezclaría dos conceptos con reglas de negocio distintas.

## Decisión

1. **Modelo propio** `Category` (`tenantId`, `nombre`, `fotoNombre`, `orden`,
   soft delete) con `@@unique([tenantId, nombre])`.
2. **Tabla puente** `SpecialtyCategory` con `@@unique([specialtyId, categoryId])`
   y borrado en cascada desde ambos lados.
3. **Sin `tenantId` en la tabla puente**, igual que `DoctorSpecialty` y
   `OfficeSpecialty`: la pertenencia se deriva de la especialidad, y añadir el
   tenant abriría la puerta a enlaces entre tenants.
4. **`GET /catalog/tree`** como modelo de lectura para la pantalla de inicio:
   categorías con sus especialidades y `doctorsCount`, más un bloque
   `uncategorized`. Descarta categorías sin especialidades.
5. **No se toca `Specialty.parentId`**: sigue siendo la jerarquía clínica.

## Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Reutilizar `Specialty.parentId` | Impide que una especialidad esté en dos categorías |
| Enum de categorías en `Specialty` | Las categorías son datos editables, no constantes de código |
| JSON con la lista de categorías en `Tenant.settings` | Sin integridad referencial ni consultas por categoría |
| Calcular la agrupación en el cliente | Duplica reglas y obliga a más peticiones |

## Consecuencias

- Cambio de esquema aditivo: dos tablas nuevas, ninguna columna existente
  cambia. Migración `20261214000000_catalog_categories`.
- El importador de catálogo necesitará las tablas planas de categorías y su
  relación (entrega B de
  [legacy-export-request.md](../legacy-export-request.md)); la respuesta
  anidada del endpoint legacy no basta.
- La app puede pedir la pantalla de inicio con **una** petición cacheable en vez
  de N+1.
- Una categoría nueva no aparece en el árbol hasta que tenga una especialidad
  asignada. Es intencional: el árbol es una vista de consumo, no de
  administración.
- Sobre `medActivo` frente a `medVisible`: decidido aparte (2026-12-17):
  `medVisible` («Disponible») decide si el médico aparece en el catálogo;
  `medActivo` no influye ([catalog-migration.md](../catalog-migration.md), 4.2).

## Verificación

- Pruebas unitarias del modelo de lectura (`catalog-tree.spec.ts`): orden,
  conteo de médicos, categorías vacías y especialidades sin categoría.
- El CI aplica la migración sobre PostgreSQL real y el seed crea categorías
  idempotentes.

## Rollback

`DROP TABLE "specialty_categories"; DROP TABLE "categories";` en una migración
inversa. No afecta a ninguna tabla existente, así que el rollback es seguro
mientras no haya datos de negocio colgando de las categorías.
