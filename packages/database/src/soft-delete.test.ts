import { describe, expect, it } from 'vitest';
import { applySoftDeleteFilter, isSoftDeleteModel, softDeleteData } from './soft-delete.js';

describe('applySoftDeleteFilter', () => {
  it('menambahkan deletedAt: null bila where kosong', () => {
    expect(applySoftDeleteFilter({})).toEqual({ where: { deletedAt: null } });
  });

  it('mempertahankan filter yang sudah ada', () => {
    expect(applySoftDeleteFilter({ where: { companyId: 'c1' }, take: 5 } as never)).toEqual({
      where: { companyId: 'c1', deletedAt: null },
      take: 5,
    });
  });

  it('tidak menimpa deletedAt yang ditentukan pemanggil (untuk membaca data terhapus)', () => {
    const args = { where: { deletedAt: { not: null } } };
    expect(applySoftDeleteFilter(args)).toBe(args);

    const includeDeleted = { where: { deletedAt: undefined } };
    expect(applySoftDeleteFilter(includeDeleted)).toBe(includeDeleted);
  });
});

describe('isSoftDeleteModel', () => {
  it('mengenali model soft delete', () => {
    expect(isSoftDeleteModel('Employee')).toBe(true);
    expect(isSoftDeleteModel('Attendance')).toBe(false);
    expect(isSoftDeleteModel(undefined)).toBe(false);
  });
});

describe('softDeleteData', () => {
  it('mengisi deletedAt dengan waktu yang diberikan', () => {
    const at = new Date('2027-01-02T03:04:05Z');
    expect(softDeleteData(at)).toEqual({ deletedAt: at });
  });
});
