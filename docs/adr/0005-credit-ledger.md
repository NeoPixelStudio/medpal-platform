# ADR 0005 — Ledger inmutable para créditos

- **Estado:** aceptado
- **Fecha:** 2026-12-10

## Contexto

Los créditos son dinero de facto dentro de la plataforma: se compran, se transfieren, se usan en citas y se reembolsan. Un campo `total_creditos` actualizado con `UPDATE` no deja rastro, no permite conciliar y es propenso a condiciones de carrera.

## Decisión

Usar un **ledger inmutable** (`credit_ledger`) con movimientos y `balance_after`. El saldo (`credit_accounts.balance`) es una proyección actualizada en la misma transacción.

Tipos de movimiento: `PURCHASE`, `REFERRAL`, `TRANSFER_IN`, `TRANSFER_OUT`, `APPOINTMENT_USE`, `REFUND`, `ADJUSTMENT`, `EXPIRATION`.

## Consecuencias

- Auditoría y conciliación completas.
- Las operaciones deben ser transaccionales e idempotentes.
- Se puede reconstruir el saldo desde el ledger.
- Requiere índices por cliente y fecha.
