/**
 * Modelo de lectura del árbol de catálogo para la pantalla de inicio.
 *
 * Se separa del servicio para poder probarlo sin base de datos: recibe lo que
 * devuelve Prisma y decide orden, forma y qué se descarta.
 */

export interface TreeSpecialtyRow {
  id: string;
  nombre: string;
  urlImage: string | null;
  _count: { doctorSpecialties: number };
}

export interface TreeCategoryRow {
  id: string;
  nombre: string;
  fotoNombre: string | null;
  orden: number;
  specialties: Array<{ specialty: TreeSpecialtyRow }>;
}

export interface TreeSpecialty {
  id: string;
  nombre: string;
  urlImage: string | null;
  doctorsCount: number;
}

export interface TreeCategory {
  id: string;
  nombre: string;
  fotoNombre: string | null;
  orden: number;
  specialties: TreeSpecialty[];
}

export interface CatalogTree {
  categories: TreeCategory[];
  /** Especialidades sin categoría: la app las muestra igual, no las esconde. */
  uncategorized: TreeSpecialty[];
}

const byName = (a: TreeSpecialty, b: TreeSpecialty): number =>
  a.nombre.localeCompare(b.nombre, 'es');

const toSpecialty = (row: TreeSpecialtyRow): TreeSpecialty => ({
  id: row.id,
  nombre: row.nombre,
  urlImage: row.urlImage,
  doctorsCount: row._count.doctorSpecialties,
});

/**
 * Construye el árbol del catálogo.
 *
 * - Ordena categorías por `orden` y luego por nombre.
 * - Ordena especialidades por nombre.
 * - Descarta categorías sin especialidades: en esta vista no aportan nada y
 *   ensucian la pantalla. Siguen existiendo en la base para administración.
 */
export const buildCatalogTree = (
  categories: TreeCategoryRow[],
  uncategorized: TreeSpecialtyRow[],
): CatalogTree => ({
  categories: [...categories]
    .sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es'))
    .map((category) => ({
      id: category.id,
      nombre: category.nombre,
      fotoNombre: category.fotoNombre,
      orden: category.orden,
      specialties: category.specialties
        .map((item) => toSpecialty(item.specialty))
        .sort(byName),
    }))
    .filter((category) => category.specialties.length > 0),
  uncategorized: uncategorized.map(toSpecialty).sort(byName),
});
