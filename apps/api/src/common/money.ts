import { Prisma } from '@prisma/client';

export type DecimalInput = number | string | Prisma.Decimal;
export type DecimalValue = Prisma.Decimal | number | string | null | undefined;

/** Construye un Decimal de Prisma desde un valor de entrada. */
export function dec(value: DecimalInput): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

/** Normaliza dinero a número con 2 decimales (USD). */
export function money(value: DecimalValue): number {
  if (value === null || value === undefined) return 0;
  return Number(new Prisma.Decimal(value).toFixed(2));
}

/** Normaliza créditos a número con 2 decimales (unidades de crédito). */
export function credits(value: DecimalValue): number {
  if (value === null || value === undefined) return 0;
  return Number(new Prisma.Decimal(value).toFixed(2));
}

/** Redondea a 2 decimales usando Decimal (sin errores de coma flotante). */
export function round2(value: DecimalInput): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function maxDecimal(...values: DecimalInput[]): Prisma.Decimal {
  return values.map(dec).reduce((a, b) => (a.greaterThan(b) ? a : b));
}
