import { ConflictException, NotFoundException } from '@nestjs/common';

/**
 * `Doctor.medActivo` significa «puede recibir citas nuevas». Es independiente
 * de `medVisible`, que solo decide si el médico aparece en el catálogo.
 *
 * Decisión 2026-12-19: un médico con `medActivo = false` sigue visible, pero
 * no se le pueden crear citas nuevas. Las citas ya existentes no se tocan.
 */
export type DoctorAcceptance = { medActivo: boolean; deletedAt?: Date | null } | null | undefined;

export function doctorAcceptsAppointments(doctor: DoctorAcceptance): boolean {
  return Boolean(doctor && doctor.deletedAt == null && doctor.medActivo);
}

export function assertDoctorAcceptsAppointments(doctor: DoctorAcceptance): void {
  if (!doctor) {
    throw new NotFoundException('Médico no encontrado');
  }
  if (!doctorAcceptsAppointments(doctor)) {
    throw new ConflictException('El médico no está recibiendo citas nuevas');
  }
}
