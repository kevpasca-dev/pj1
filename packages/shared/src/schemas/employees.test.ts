import { describe, expect, it } from 'vitest';
import { buildDepartmentTree, companySettingsPatchSchema, timezoneSchema } from './organization';
import { createEmployeeSchema, dateOnlySchema, updateMyProfileSchema } from './employees';

const base = { employeeNo: 'emp-01', fullName: 'Siti Rahma', joinDate: '2025-01-02' };

describe('createEmployeeSchema', () => {
  it('menormalkan NIK & mengubah string kosong menjadi undefined', () => {
    const parsed = createEmployeeSchema.parse({ ...base, email: '', phone: ' ', departmentId: '' });
    expect(parsed.employeeNo).toBe('EMP-01');
    expect(parsed.email).toBeUndefined();
    expect(parsed.departmentId).toBeUndefined();
    expect(parsed.employmentStatus).toBe('PERMANENT');
  });

  it('email wajib bila membuat akun; tanggal lahir sebelum tanggal masuk', () => {
    expect(createEmployeeSchema.safeParse({ ...base, createAccount: true }).success).toBe(false);
    expect(createEmployeeSchema.safeParse({ ...base, birthDate: '2026-01-01' }).success).toBe(
      false,
    );
  });

  it('dateOnlySchema menolak tanggal yang tidak ada', () => {
    expect(dateOnlySchema.safeParse('2025-02-29').success).toBe(false);
    expect(dateOnlySchema.safeParse('2024-02-29').success).toBe(true);
  });

  it('profil saya hanya menerima field terbatas', () => {
    const parsed = updateMyProfileSchema.parse({ phone: '0812-3456-7890', fullName: 'Ganti' });
    expect(parsed).toEqual({ phone: '0812-3456-7890' });
  });
});

describe('organisasi', () => {
  it('timezoneSchema & pengaturan perusahaan', () => {
    expect(timezoneSchema.safeParse('Asia/Makassar').success).toBe(true);
    expect(timezoneSchema.safeParse('Mars/Olympus').success).toBe(false);
    expect(companySettingsPatchSchema.safeParse({ face: { verifyThreshold: 0.1 } }).success).toBe(
      false,
    );
    expect(companySettingsPatchSchema.safeParse({ auth: { foo: 1 } }).success).toBe(false);
    expect(
      companySettingsPatchSchema.safeParse({ face: { enrollPhotosMin: 5, enrollPhotosMax: 3 } })
        .success,
    ).toBe(false);
  });

  it('buildDepartmentTree menyusun pohon', () => {
    const tree = buildDepartmentTree([
      { id: 'b', parentId: 'a', name: 'Rekrutmen' },
      { id: 'a', parentId: null, name: 'SDM' },
      { id: 'c', parentId: null, name: 'Keuangan' },
    ]);
    expect(tree.map((n) => n.name)).toEqual(['Keuangan', 'SDM']);
    expect(tree[1]!.children.map((n) => (n as { name: string }).name)).toEqual(['Rekrutmen']);
  });
});
