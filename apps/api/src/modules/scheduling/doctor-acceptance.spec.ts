import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  assertDoctorAcceptsAppointments,
  doctorAcceptsAppointments,
} from './doctor-acceptance';

describe('doctorAcceptsAppointments', () => {
  it('acepta al médico con medActivo y sin borrar', () => {
    assert.equal(doctorAcceptsAppointments({ medActivo: true, deletedAt: null }), true);
  });

  it('rechaza al médico con medActivo apagado', () => {
    assert.equal(doctorAcceptsAppointments({ medActivo: false, deletedAt: null }), false);
  });

  it('rechaza al médico borrado o ausente', () => {
    assert.equal(doctorAcceptsAppointments({ medActivo: true, deletedAt: new Date() }), false);
    assert.equal(doctorAcceptsAppointments(null), false);
  });
});

describe('assertDoctorAcceptsAppointments', () => {
  it('lanza 404 si el médico no existe', () => {
    assert.throws(() => assertDoctorAcceptsAppointments(null), NotFoundException);
  });

  it('lanza 409 si el médico no recibe citas nuevas', () => {
    assert.throws(
      () => assertDoctorAcceptsAppointments({ medActivo: false, deletedAt: null }),
      (error: unknown) =>
        error instanceof ConflictException &&
        /no está recibiendo citas nuevas/.test(error.message),
    );
  });
});
