import { describe, expect, it } from 'vitest';
import { buildPaginationMeta, paginationQuerySchema } from './api';
import { loginSchema } from './schemas/auth';

describe('buildPaginationMeta', () => {
  it('menghitung total halaman', () => {
    expect(buildPaginationMeta(1, 20, 45)).toEqual({
      page: 1,
      pageSize: 20,
      total: 45,
      totalPages: 3,
    });
  });

  it('mengembalikan 0 halaman bila tidak ada data', () => {
    expect(buildPaginationMeta(1, 20, 0).totalPages).toBe(0);
  });
});

describe('paginationQuerySchema', () => {
  it('memberi nilai default & mengonversi string query', () => {
    expect(paginationQuerySchema.parse({ page: '2' })).toEqual({ page: 2, pageSize: 20 });
  });

  it('menolak pageSize di atas batas', () => {
    expect(paginationQuerySchema.safeParse({ pageSize: '1000' }).success).toBe(false);
  });
});

describe('loginSchema', () => {
  it('menolak password kosong', () => {
    expect(loginSchema.safeParse({ identifier: 'budi@corp.id', password: '' }).success).toBe(false);
  });
});
