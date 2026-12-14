# ADR 0001 — Monolito modular antes que microservicios

- **Estado:** aceptado
- **Fecha:** 2026-12-10

## Contexto

La plataforma tiene dominios claros (auth, catálogo, citas, pagos, créditos, notificaciones, contenido, soporte), pero el equipo es pequeño y el producto aún va a evolucionar rápido. Un sistema distribuido añadiría latencia, complejidad operativa y consistencia eventual justo donde el negocio exige transacciones fuertes (citas y créditos).

## Decisión

Construir un **monolito modular** con NestJS y fronteras explícitas por módulo. Cada módulo expone servicios de aplicación y no accede a tablas de otro módulo sin pasar por su API interna.

## Consecuencias

- Un solo despliegue y transacciones locales.
- Menos coste operativo y menor tiempo de iteración.
- Las fronteras permiten extraer un módulo a servicio si el volumen o el equipo lo justifican.
- Hay que disciplinar las dependencias entre módulos y evitar el “monolito bola de barro”.
