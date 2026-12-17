import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { catalogDoctorWhere } from './doctor-visibility';

describe('catalogDoctorWhere', () => {
  it('limita al tenant, excluye borrados y exige «Disponible» (medVisible)', () => {
    assert.deepEqual(catalogDoctorWhere('t1'), {
      tenantId: 't1',
      deletedAt: null,
      medVisible: true,
    });
  });

  it('no filtra por medActivo: un médico sin citas nuevas sigue en el catálogo', () => {
    assert.equal('medActivo' in catalogDoctorWhere('t1'), false);
  });
});
