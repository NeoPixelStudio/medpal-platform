import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCatalogTree, type TreeCategoryRow, type TreeSpecialtyRow } from './catalog-tree';

const specialty = (
  id: string,
  nombre: string,
  doctorsCount = 0,
  urlImage: string | null = null,
): TreeSpecialtyRow => ({
  id,
  nombre,
  urlImage,
  _count: { doctorSpecialties: doctorsCount },
});

const category = (
  id: string,
  nombre: string,
  orden: number,
  specialties: TreeSpecialtyRow[],
  fotoNombre: string | null = null,
): TreeCategoryRow => ({
  id,
  nombre,
  fotoNombre,
  orden,
  specialties: specialties.map((item) => ({ specialty: item })),
});

describe('buildCatalogTree', () => {
  it('convierte el conteo de médicos y conserva la imagen', () => {
    const tree = buildCatalogTree(
      [category('c1', 'Organismo', 1, [specialty('s1', 'Cardiología', 3, 'https://…/c.jpg')])],
      [],
    );
    assert.deepEqual(tree.categories[0]?.specialties[0], {
      id: 's1',
      nombre: 'Cardiología',
      urlImage: 'https://…/c.jpg',
      doctorsCount: 3,
    });
  });

  it('ordena categorías por orden y luego por nombre', () => {
    const tree = buildCatalogTree(
      [
        category('c3', 'Zeta', 2, [specialty('s3', 'Uno')]),
        category('c1', 'Beta', 1, [specialty('s1', 'Uno')]),
        category('c2', 'Alfa', 2, [specialty('s2', 'Uno')]),
      ],
      [],
    );
    assert.deepEqual(
      tree.categories.map((item) => item.id),
      ['c1', 'c2', 'c3'],
    );
  });

  it('ordena especialidades por nombre dentro de la categoría', () => {
    const tree = buildCatalogTree(
      [
        category('c1', 'Organismo', 1, [
          specialty('s2', 'Traumatología'),
          specialty('s1', 'Cardiología'),
          specialty('s3', 'Ánimo'),
        ]),
      ],
      [],
    );
    assert.deepEqual(
      tree.categories[0]?.specialties.map((item) => item.nombre),
      ['Ánimo', 'Cardiología', 'Traumatología'],
    );
  });

  it('descarta categorías sin especialidades', () => {
    const tree = buildCatalogTree(
      [
        category('vacia', 'Vacía', 1, []),
        category('llena', 'Llena', 2, [specialty('s1', 'Pediatría')]),
      ],
      [],
    );
    assert.deepEqual(
      tree.categories.map((item) => item.id),
      ['llena'],
    );
  });

  it('devuelve las especialidades sin categoría ordenadas', () => {
    const tree = buildCatalogTree(
      [],
      [specialty('s2', 'Oftalmología'), specialty('s1', 'Odontología')],
    );
    assert.deepEqual(
      tree.uncategorized.map((item) => item.nombre),
      ['Odontología', 'Oftalmología'],
    );
  });

  it('tolera un catálogo vacío', () => {
    assert.deepEqual(buildCatalogTree([], []), { categories: [], uncategorized: [] });
  });

  it('no muta las filas recibidas', () => {
    const rows = [
      category('c1', 'Organismo', 1, [specialty('s2', 'Zeta'), specialty('s1', 'Alfa')]),
    ];
    const before = JSON.stringify(rows);
    buildCatalogTree(rows, []);
    assert.equal(JSON.stringify(rows), before);
  });
});
