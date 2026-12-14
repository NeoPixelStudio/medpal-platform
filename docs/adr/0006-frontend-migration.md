# ADR 0006 — Migración incremental del frontend

- **Estado:** aceptado
- **Fecha:** 2026-12-10

## Contexto

Se aceptan cambios en el frontend, pero reescribir toda la app Ionic de golpe es riesgoso: 40+ páginas, flujos de pago y estados locales. Además, el backend actual sigue vivo y puede servir como referencia.

## Decisión

Migrar con el patrón **strangler**:

1. Generar el SDK desde OpenAPI.
2. Introducir un `ApiClient` que apunte a `/api/v1`.
3. Migrar servicios por módulo (auth, catálogo, perfil, citas, créditos).
4. Usar feature flags para alternar backend viejo/nuevo.
5. Modernizar Angular/Ionic/Capacitor después de estabilizar la integración.

## Consecuencias

- Se reduce el riesgo y se puede revertir por módulo.
- Durante la transición conviven dos contratos.
- Hay que eliminar deuda del cliente: RSA, hosts Heroku, headers defectuosos y `any`.
