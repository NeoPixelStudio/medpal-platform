import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  paged,
  resolvePagination,
} from './pagination';

describe('resolvePagination', () => {
  it('usa valores por defecto cuando no hay parámetros', () => {
    assert.deepEqual(resolvePagination({}), {
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      skip: 0,
      take: DEFAULT_PAGE_SIZE,
    });
  });

  it('acepta strings numéricos de la query', () => {
    assert.deepEqual(resolvePagination({ page: '3', pageSize: '10' }), {
      page: 3,
      pageSize: 10,
      skip: 20,
      take: 10,
    });
  });

  it('limita el tamaño máximo de página', () => {
    assert.equal(resolvePagination({ pageSize: '9999' }).pageSize, MAX_PAGE_SIZE);
  });

  it('corrige páginas y tamaños inválidos', () => {
    const result = resolvePagination({ page: '0', pageSize: '-5' });
    assert.equal(result.page, 1);
    assert.equal(result.pageSize, DEFAULT_PAGE_SIZE);
  });

  it('trunca decimales en lugar de redondear', () => {
    const result = resolvePagination({ page: '2.9', pageSize: '7.8' });
    assert.equal(result.page, 2);
    assert.equal(result.pageSize, 7);
    assert.equal(result.skip, 7);
  });
});

describe('paged', () => {
  it('calcula metadatos de paginación', () => {
    assert.deepEqual(paged([1, 2], 25, 2, 10), {
      items: [1, 2],
      meta: { total: 25, page: 2, pageSize: 10, totalPages: 3 },
    });
  });

  it('no divide por cero', () => {
    assert.equal(paged([], 0, 1, 0).meta.totalPages, 0);
  });
});
