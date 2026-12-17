import type { Prisma } from '@prisma/client';

/**
 * Regla de negocio confirmada el 2026-12-17: un médico aparece en el catálogo
 * y en su ficha pública solo si tiene activado «Disponible» (`medVisible`).
 *
 * `medActivo` («puede recibir citas») no decide si aparece: en el sistema
 * anterior 11 de 14 médicos lo tienen apagado y el catálogo los muestra igual.
 *
 * Ver docs/catalog-migration.md, 4.2.
 */
export const catalogDoctorWhere = (tenantId: string): Prisma.DoctorWhereInput => ({
  tenantId,
  deletedAt: null,
  medVisible: true,
});
