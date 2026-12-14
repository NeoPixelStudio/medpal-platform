# ADR 0007 — Verificación automatizada y CI

- Estado: aceptado
- Fecha: 2026-12-11

## Contexto

La plataforma mueve dinero y franjas de agenda. Un cambio de esquema, un error de
redondeo o un contrato OpenAPI desincronizado rompe la app sin que el typecheck lo
detecte. Además, el entorno local de desarrollo no siempre tiene PostgreSQL, así que
la verificación de integración no puede depender de la máquina de cada persona.

## Decisión

1. **Pruebas con el runner nativo de Node** (`node:test`) ejecutadas con `tsx`.
   Sin framework adicional. Cubren las piezas donde un error es caro y difícil de ver
   en revisión: conversión de zonas horarias, dinero con `Decimal`, paginación y el
   cliente HTTP del SDK (tokens, refresh, idempotencia, RFC 7807, timeout).
2. **Smoke test ejecutable** (`scripts/smoke.mjs`) contra una API real: salud, login,
   catálogo, disponibilidad, reserva idempotente con créditos, saldo y cancelación con
   reembolso. Se puede correr en local y en CI con las mismas variables.
3. **CI en GitHub Actions** con PostgreSQL (`pgvector/pgvector:pg16`) y Redis como
   servicios. El pipeline ejecuta, en orden: `npm ci`, generación de Prisma, lint,
   build, pruebas, validación del esquema, exportación de OpenAPI con verificación de
   que no hay deriva (`git diff`), migraciones, seed y smoke test.
4. **El contrato es un artefacto versionado.** Si alguien cambia un DTO sin regenerar
   `openapi/`, CI falla.

## Consecuencias

- La integración real (migración + seed + HTTP) queda verificada en cada push, aunque
  la máquina local no tenga Docker.
- Los secretos del pipeline son propios del job de CI y no se reutilizan en otros
  entornos.
- Las pruebas no cubren todavía la concurrencia de reservas ni el webhook firmado;
  esos casos requieren pruebas de integración dedicadas y quedan en el roadmap.
- `npm test` es obligatorio antes de cerrar una tarea, junto con `npm run lint` y
  `npm run build`.
