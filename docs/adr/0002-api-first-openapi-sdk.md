# ADR 0002 — API-first con OpenAPI y SDK generado

- **Estado:** aceptado
- **Fecha:** 2026-12-10

## Contexto

El cliente actual consume un contrato heterogéneo, con `any`, casing mezclado y envelopes distintos. Eso hizo difícil reconstruir el backend y aumenta el riesgo de regresiones. Además, se quiere que agentes y nuevas superficies consuman la plataforma.

## Decisión

Definir la API v1 con **OpenAPI 3.1** como fuente de verdad, generar un **SDK TypeScript** y usarlo en la app, el admin y el Agent Gateway. Los cambios de contrato se validan en CI con `openapi diff` y contract tests.

## Consecuencias

- Tipado fuerte de extremo a extremo.
- Menos errores de integración y mejor experiencia para agentes de código.
- Hay que versionar y documentar cada cambio.
- El SDK se publica como paquete interno del monorepo.
