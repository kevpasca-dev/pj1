import { describe, expect, it } from 'vitest';
import { availableLeave, computeCarryOver, computeEntitlement, floorHalf } from './requests';

const base = {
  annualQuota: 12,
  accrueMonthly: false,
  year: 2026,
  joinDate: '2020-03-15',
  asOfMonth: 6,
};

describe('saldo cuti (T-07.02)', () => {
  it('floorHalf membulatkan ke bawah kelipatan 0,5', () => {
    expect(floorHalf(4.99)).toBe(4.5);
    expect(floorHalf(5)).toBe(5);
    expect(floorHalf(0.49)).toBe(0);
    expect(floorHalf(2.5000000001)).toBe(2.5);
  });

  it('hak penuh untuk karyawan lama tanpa akrual', () => {
    expect(computeEntitlement(base)).toBe(12);
  });

  it('proporsional untuk karyawan yang masuk tahun berjalan', () => {
    // Masuk Maret → 10 bulan (Mar–Des) × 12/12.
    expect(computeEntitlement({ ...base, joinDate: '2026-03-20' })).toBe(10);
    // Kuota 14: 14 × 10/12 = 11,67 → 11,5.
    expect(computeEntitlement({ ...base, annualQuota: 14, joinDate: '2026-03-01' })).toBe(11.5);
    expect(computeEntitlement({ ...base, joinDate: '2026-12-31' })).toBe(1);
  });

  it('akrual bulanan hanya menghitung bulan yang sudah berjalan', () => {
    expect(computeEntitlement({ ...base, accrueMonthly: true, asOfMonth: 6 })).toBe(6);
    expect(
      computeEntitlement({ ...base, accrueMonthly: true, joinDate: '2026-04-01', asOfMonth: 6 }),
    ).toBe(3);
    // Bulan masuk setelah bulan berjalan → belum ada hak.
    expect(
      computeEntitlement({ ...base, accrueMonthly: true, joinDate: '2026-08-01', asOfMonth: 6 }),
    ).toBe(0);
    expect(computeEntitlement({ ...base, accrueMonthly: true, asOfMonth: 15 })).toBe(12);
    expect(computeEntitlement({ ...base, accrueMonthly: true, asOfMonth: -1 })).toBe(0);
  });

  it('karyawan yang masuk tahun depan belum punya hak', () => {
    expect(computeEntitlement({ ...base, joinDate: '2027-01-02' })).toBe(0);
  });

  it('carry-over dibatasi maksimum dan tidak pernah negatif', () => {
    expect(computeCarryOver(8, 5)).toBe(5);
    expect(computeCarryOver(3.7, 5)).toBe(3.5);
    expect(computeCarryOver(-2, 5)).toBe(0);
    expect(computeCarryOver(4, 0)).toBe(0);
  });

  it('sisa = hak + carry-over + penyesuaian − terpakai − menunggu', () => {
    expect(
      availableLeave({ entitled: 12, carriedOver: 2, adjustment: -1, used: 4.5, pending: 1 }),
    ).toBe(7.5);
    expect(
      availableLeave({ entitled: 0.1, carriedOver: 0.2, adjustment: 0, used: 0, pending: 0 }),
    ).toBe(0.3);
    expect(
      availableLeave({ entitled: 2, carriedOver: 0, adjustment: 0, used: 3, pending: 0 }),
    ).toBe(-1);
  });
});
