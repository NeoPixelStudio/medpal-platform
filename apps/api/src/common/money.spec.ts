import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Prisma } from '@prisma/client';
import { credits, dec, maxDecimal, money, round2 } from './money';

describe('money', () => {
  it('normaliza a dos decimales', () => {
    assert.equal(money('12.345'), 12.35);
    assert.equal(money(10), 10);
  });

  it('trata nulos como cero', () => {
    assert.equal(money(null), 0);
    assert.equal(money(undefined), 0);
  });

  it('no pierde precisión con Decimal', () => {
    assert.equal(money(new Prisma.Decimal('0.1').plus('0.2')), 0.3);
  });
});

describe('credits', () => {
  it('devuelve unidades con dos decimales', () => {
    assert.equal(credits('4.567'), 4.57);
    assert.equal(credits(3), 3);
  });
});

describe('round2', () => {
  it('redondea hacia arriba en el medio', () => {
    assert.equal(round2(1.005).toFixed(2), '1.01');
    assert.equal(round2(1.004).toFixed(2), '1.00');
  });

  it('redondea negativos correctamente', () => {
    assert.equal(round2(-1.005).toFixed(2), '-1.01');
  });
});

describe('dec y maxDecimal', () => {
  it('construye Decimal desde varios tipos', () => {
    assert.equal(dec('2.5').plus('2.5').toFixed(2), '5.00');
    assert.equal(dec(4).toFixed(2), '4.00');
  });

  it('elige el mayor de una lista', () => {
    assert.equal(maxDecimal(1, '5.25', 3).toFixed(2), '5.25');
  });
});
