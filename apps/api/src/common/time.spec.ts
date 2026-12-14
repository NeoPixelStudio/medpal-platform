import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addDaysToDateString,
  eachDateInclusive,
  isValidTimeZone,
  minutesToTime,
  parseDateString,
  parseTimeToMinutes,
  partsInTimeZone,
  timeZoneOffsetMs,
  zonedTimeToUtc,
} from './time';

const GUAYAQUIL = 'America/Guayaquil';

describe('parseDateString', () => {
  it('acepta una fecha válida', () => {
    assert.deepEqual(parseDateString('2026-12-15'), { year: 2026, month: 12, day: 15 });
  });

  it('rechaza formato incorrecto', () => {
    assert.throws(() => parseDateString('15-12-2026'), /Fecha inválida/);
  });

  it('rechaza fechas que no existen en el calendario', () => {
    assert.throws(() => parseDateString('2026-02-30'), /Fecha inválida/);
    assert.throws(() => parseDateString('2025-02-29'), /Fecha inválida/);
  });

  it('acepta el 29 de febrero de un año bisiesto', () => {
    assert.deepEqual(parseDateString('2028-02-29'), { year: 2028, month: 2, day: 29 });
  });
});

describe('aritmética de fechas', () => {
  it('suma días cruzando fin de mes y de año', () => {
    assert.equal(addDaysToDateString('2026-12-31', 1), '2027-01-01');
    assert.equal(addDaysToDateString('2026-02-28', 1), '2026-03-01');
    assert.equal(addDaysToDateString('2028-02-28', 1), '2028-02-29');
  });

  it('genera un rango inclusivo', () => {
    assert.deepEqual(eachDateInclusive('2026-12-30', '2027-01-02'), [
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('devuelve un solo día cuando desde y hasta coinciden', () => {
    assert.deepEqual(eachDateInclusive('2026-06-01', '2026-06-01'), ['2026-06-01']);
  });
});

describe('horas del día', () => {
  it('convierte "HH:mm" a minutos', () => {
    assert.equal(parseTimeToMinutes('00:00'), 0);
    assert.equal(parseTimeToMinutes('09:30'), 570);
    assert.equal(parseTimeToMinutes('23:59'), 1439);
  });

  it('rechaza horas fuera de rango', () => {
    assert.equal(parseTimeToMinutes('24:00'), null);
    assert.equal(parseTimeToMinutes('12:60'), null);
    assert.equal(parseTimeToMinutes('9:30'), null);
  });

  it('vuelve de minutos a "HH:mm"', () => {
    assert.equal(minutesToTime(570), '09:30');
    assert.equal(minutesToTime(1439), '23:59');
  });
});

describe('zonas horarias', () => {
  it('valida zonas IANA', () => {
    assert.equal(isValidTimeZone(GUAYAQUIL), true);
    assert.equal(isValidTimeZone('No/Existe'), false);
  });

  it('conoce el desfase fijo de Guayaquil (-05:00)', () => {
    const date = new Date('2026-12-15T14:00:00.000Z');
    assert.equal(timeZoneOffsetMs(date, GUAYAQUIL), -5 * 3_600_000);
  });

  it('convierte hora local del tenant a UTC', () => {
    // 09:00 en Guayaquil (UTC-5) son las 14:00 UTC.
    assert.equal(
      zonedTimeToUtc(2026, 12, 15, 9, 0, GUAYAQUIL).toISOString(),
      '2026-12-15T14:00:00.000Z',
    );
  });

  it('descompone un instante UTC en la hora local', () => {
    const parts = partsInTimeZone(new Date('2026-12-15T14:00:00.000Z'), GUAYAQUIL);
    assert.equal(parts.hour, 9);
    assert.equal(parts.minute, 0);
    assert.equal(parts.day, 15);
  });

  it('respeta el horario de verano de otras zonas', () => {
    // Madrid en enero es UTC+1 y en julio UTC+2.
    assert.equal(
      zonedTimeToUtc(2026, 1, 15, 12, 0, 'Europe/Madrid').toISOString(),
      '2026-01-15T11:00:00.000Z',
    );
    assert.equal(
      zonedTimeToUtc(2026, 7, 15, 12, 0, 'Europe/Madrid').toISOString(),
      '2026-07-15T10:00:00.000Z',
    );
  });
});
