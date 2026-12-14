import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_TENANT_SETTINGS, mergeTenantSettings } from './tenant-settings';

describe('mergeTenantSettings', () => {
  it('devuelve los valores por defecto si no hay configuración', () => {
    assert.deepEqual(mergeTenantSettings(null), DEFAULT_TENANT_SETTINGS);
    assert.deepEqual(mergeTenantSettings('texto'), DEFAULT_TENANT_SETTINGS);
    assert.deepEqual(mergeTenantSettings([]), DEFAULT_TENANT_SETTINGS);
  });

  it('respeta los valores válidos guardados', () => {
    const settings = mergeTenantSettings({
      maxReschedules: 2,
      cancellationWindowHours: 6,
      creditValue: 5.5,
    });
    assert.equal(settings.maxReschedules, 2);
    assert.equal(settings.cancellationWindowHours, 6);
    assert.equal(settings.creditValue, 5.5);
    // Lo que no viene en el JSON conserva el valor por defecto.
    assert.equal(settings.minLeadMinutes, DEFAULT_TENANT_SETTINGS.minLeadMinutes);
  });

  it('ignora valores inválidos sin romper el resto', () => {
    const settings = mergeTenantSettings({
      maxReschedules: -1,
      cancellationWindowHours: 'mucho',
      minLeadMinutes: Number.NaN,
      paymentDeadlineHours: 4,
    });
    assert.equal(settings.maxReschedules, DEFAULT_TENANT_SETTINGS.maxReschedules);
    assert.equal(
      settings.cancellationWindowHours,
      DEFAULT_TENANT_SETTINGS.cancellationWindowHours,
    );
    assert.equal(settings.minLeadMinutes, DEFAULT_TENANT_SETTINGS.minLeadMinutes);
    assert.equal(settings.paymentDeadlineHours, 4);
  });

  it('ignora claves desconocidas', () => {
    const settings = mergeTenantSettings({ otraCosa: 99 });
    assert.equal(Object.prototype.hasOwnProperty.call(settings, 'otraCosa'), false);
    assert.deepEqual(Object.keys(settings).sort(), [
      'affiliateDiscountPercent',
      'cancellationWindowHours',
      'creditValue',
      'maxReschedules',
      'minLeadMinutes',
      'paymentDeadlineHours',
    ]);
  });
});
