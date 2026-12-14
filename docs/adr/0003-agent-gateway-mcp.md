# ADR 0003 — Agent Gateway sobre MCP

- **Estado:** aceptado
- **Fecha:** 2026-12-10

## Contexto

Se quiere que agentes de IA puedan dar soporte y operar la plataforma con el tiempo. Exponer la API directamente a un LLM es riesgoso: permisos amplios, acciones irreversibles, prompt injection y falta de auditoría.

## Decisión

Crear un **Agent Gateway** basado en el Model Context Protocol (MCP) que expone tools de negocio con:

- scopes y tenant,
- nivel de riesgo,
- idempotencia,
- aprobación humana para acciones críticas,
- auditoría de cada invocación,
- límites de coste y rate limit.

El modo por defecto es `readonly`; las escrituras se habilitan por política.

## Consecuencias

- Los agentes operan sobre capacidades acotadas y auditables.
- Hay que mantener el catálogo de tools y sus evaluaciones.
- Las acciones críticas requieren una consola de aprobación.
- El Gateway añade una capa, pero elimina el riesgo de dar la API completa al modelo.
