export interface TenantSettings {
  /** Reagendamientos permitidos por cita. */
  maxReschedules: number;
  /** Horas mínimas antes de la cita para cancelar sin penalización. */
  cancellationWindowHours: number;
  /** Antelación mínima (minutos) para reservar. */
  minLeadMinutes: number;
  /** Horas que se mantiene una cita pendiente de pago antes de expirar. */
  paymentDeadlineHours: number;
  /** Valor monetario de 1 crédito (USD). */
  creditValue: number;
  /** Descuento por afiliación si la oficina lo habilita (porcentaje 0-100). */
  affiliateDiscountPercent: number;
}

export const DEFAULT_TENANT_SETTINGS: TenantSettings = {
  maxReschedules: 1,
  cancellationWindowHours: 2,
  minLeadMinutes: 30,
  paymentDeadlineHours: 20,
  creditValue: 4,
  affiliateDiscountPercent: 0,
};

/** Mezcla la configuración guardada (JSON) con los valores por defecto. */
export function mergeTenantSettings(raw: unknown): TenantSettings {
  const settings = { ...DEFAULT_TENANT_SETTINGS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return settings;
  }
  const data = raw as Record<string, unknown>;
  const numericKeys: Array<keyof TenantSettings> = [
    'maxReschedules',
    'cancellationWindowHours',
    'minLeadMinutes',
    'paymentDeadlineHours',
    'creditValue',
    'affiliateDiscountPercent',
  ];
  for (const key of numericKeys) {
    const value = data[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      settings[key] = value;
    }
  }
  return settings;
}
