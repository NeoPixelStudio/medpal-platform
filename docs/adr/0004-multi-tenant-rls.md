# ADR 0004 — Multi-tenant con `tenant_id` y RLS opcional

- **Estado:** aceptado
- **Fecha:** 2026-12-10

## Contexto

El backend original usa una empresa fija (`00000000-0000-0000-0000-000000000001`), pero el modelo de datos y las rutas sugieren multi-tenant. Aunque hoy haya una sola empresa, queremos evitar una migración dolorosa si se añaden más.

## Decisión

Incluir `tenant_id` en todas las tablas de negocio desde el inicio. Resolver el tenant por header `x-tenant-id`, subdominio o claim del token. Aplicar filtro obligatorio en repositorios y, si se espera más de una empresa, activar **Row Level Security** en PostgreSQL como defensa en profundidad.

## Consecuencias

- Coste bajo ahora, ahorro alto después.
- Todas las consultas deben incluir el tenant; los tests deben cubrir aislamiento.
- RLS requiere disciplina con el rol de conexión y las políticas.
