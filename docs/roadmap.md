# Roadmap

| Fase | Duración orientativa | Entregables | Criterio de aceptación |
|---|---|---|---|
| 0. Descubrimiento | 2 semanas | HAR del backend vivo, ERD, OpenAPI draft, ADRs, repo/CI | Contrato y alcance validados |
| 1. Núcleo | 4 semanas | Auth, tenants, users, clients, catálogo, admin seed, SDK | La app puede login y leer catálogo/perfil |
| 2. Agenda y dinero | 5 semanas | Oficinas, horarios, disponibilidad, citas, ledger, pagos sandbox | Reserva/cancelación/reagendamiento con concurrencia e idempotencia |
| 3. Migración app | 4 semanas | ApiClient, migración por módulos, feature flags, fixes | La app funciona contra v1 en staging |
| 4. Resto + agente lectura | 4 semanas | Notificaciones, contenido, soporte, admin, Agent Gateway read-only | Soporte consulta sin riesgo |
| 5. Agente escritura + hardening | 4 semanas | Tools de escritura con aprobación, RAG, evals, load/security tests | Agente opera con auditoría y límites |

Total orientativo: **5-6 meses** con 2-4 personas. Ajustar según equipo y alcance.

## Hitos técnicos

- [x] Monorepo y npm workspaces.
- [x] Esquema Prisma y migración inicial.
- [x] OpenAPI v1 y SDK.
- [x] Auth con refresh y roles.
- [x] Catálogo y perfiles.
- [x] Disponibilidad y reserva transaccional.
- [x] Ledger de créditos.
- [x] Pagos sandbox + webhook.
- [x] Agent Gateway read-only.
- [x] Pruebas unitarias (API y SDK) y smoke test.
- [x] Integración del SDK en `appMedpal` con feature flags (apagado).
- [x] Importación de usuarios legacy (script, fixture y verificación en CI).
- [x] CI en verde en GitHub: lint, build, pruebas, contrato, codificación, migración, seed, importación del fixture y smoke.
- [x] Contrato del catálogo legacy observado y documentado (falta la entrega de datos).
- [x] Modelo de categorías y `GET /catalog/tree` (ADR 0008, mergeado).
- [x] Visibilidad del catálogo: un médico aparece solo con «Disponible» (`medVisible`).
- [x] Inventario del panel web de profesionales (`webmedpal`): 216 URLs, 5 roles y
      huecos frente a v1 ([web-panel-migration.md](web-panel-migration.md)).
- [x] Auth de profesionales en v1 (punto 1.1 del plan del panel): roles
      `ROLE_SEC`/`ROLE_LAB`/`ROLE_INS` con perfiles, registro y activación de
      médicos e instituciones, `GET /auth/me?role=` con `legacyRoleCode`
      ([ADR 0009](adr/0009-auth-profesionales-v1.md)).
- [ ] Migración del panel web por módulos (siguiente: adaptador de auth y
      catálogo en modo administración).
- [ ] Importación real de datos legacy (usuarios y catálogo): **al final**, no bloquea
      el arranque (decisión 2026-12-17; muchos usuarios anteriores ya no usan la
      plataforma). El importador de usuarios ya existe y está probado en CI.
- [ ] Entornos de staging y producción.
- [ ] ApiClient en la app (fachada lista; falta activar módulos).
- [ ] Migración de `auth` con usuarios reales (depende de la importación legacy,
      ahora al final).
- [ ] Consola de aprobaciones.
- [ ] Evals de agentes.
- [ ] Load/security tests.
