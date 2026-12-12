import {
  availableLeave,
  computeCarryOver,
  computeEntitlement,
  createLeaveRequestSchema,
  createCorrectionSchema,
} from '@hris/shared';
import { describe, expect, it } from 'vitest';
import type { AssignmentInfo, ShiftInfo } from '../scheduling/schedule-core.js';
import {
  computeLeaveDays,
  overtimeInterval,
  rangesOverlap,
  verifyOvertime,
} from './request-core.js';

const REG: ShiftInfo = {
  id: 'shift-REG',
  code: 'REG',
  name: 'Reguler',
  startMinute: 8 * 60,
  endMinute: 17 * 60,
  crossesMidnight: false,
  lateToleranceMin: 10,
  earlyCheckinMin: 60,
  breakMinutes: 60,
  color: null,
};

/** Shift 6 hari (Senin–Sabtu), Minggu off; anchor Senin 4 Jan 2027. */
const sixDays: AssignmentInfo = {
  id: 'a1',
  startDate: '2027-01-01',
  endDate: null,
  cycleAnchorDate: '2027-01-04',
  schedule: { id: 's1', name: '6 hari', cycleDays: 7, days: [REG, REG, REG, REG, REG, REG, null] },
};

describe('computeLeaveDays', () => {
  it('tanpa jadwal: akhir pekan & hari libur tidak dihitung', () => {
    // Jumat 8 Jan – Selasa 12 Jan 2027; Senin 11 Jan libur.
    const result = computeLeaveDays({
      startDate: '2027-01-08',
      endDate: '2027-01-12',
      halfDay: false,
      assignments: [],
      holidays: new Set(['2027-01-11']),
    });
    expect(result.dates).toEqual(['2027-01-08', '2027-01-12']);
    expect(result.totalDays).toBe(2);
    expect(result.skipped.map((s) => s.reason)).toEqual(['WEEKEND', 'WEEKEND', 'HOLIDAY']);
  });

  it('dengan jadwal: hari ber-shift (termasuk Sabtu) dihitung, hari off tidak', () => {
    const result = computeLeaveDays({
      startDate: '2027-01-08',
      endDate: '2027-01-11',
      halfDay: false,
      assignments: [sixDays],
      holidays: new Set(),
    });
    expect(result.dates).toEqual(['2027-01-08', '2027-01-09', '2027-01-11']);
    expect(result.skipped).toEqual([{ date: '2027-01-10', reason: 'DAY_OFF' }]);
  });

  it('setengah hari = 0,5; pada hari libur = 0', () => {
    const base = { assignments: [], holidays: new Set(['2027-01-11']), halfDay: true };
    expect(
      computeLeaveDays({ ...base, startDate: '2027-01-12', endDate: '2027-01-12' }).totalDays,
    ).toBe(0.5);
    expect(
      computeLeaveDays({ ...base, startDate: '2027-01-11', endDate: '2027-01-11' }).totalDays,
    ).toBe(0);
  });

  it('rentang beririsan', () => {
    expect(rangesOverlap('2027-01-01', '2027-01-05', '2027-01-05', '2027-01-09')).toBe(true);
    expect(rangesOverlap('2027-01-01', '2027-01-04', '2027-01-05', '2027-01-09')).toBe(false);
  });
});

describe('saldo cuti', () => {
  it('hak penuh, proporsional sejak bulan masuk, dan akrual bulanan', () => {
    const base = { annualQuota: 12, accrueMonthly: false, year: 2027, asOfMonth: 3 };
    expect(computeEntitlement({ ...base, joinDate: '2020-05-01' })).toBe(12);
    // Masuk Juli 2027 → 6 bulan penuh.
    expect(computeEntitlement({ ...base, joinDate: '2027-07-15' })).toBe(6);
    expect(computeEntitlement({ ...base, joinDate: '2028-01-01' })).toBe(0);
    // Akrual: s.d. Maret = 3 hari.
    expect(computeEntitlement({ ...base, accrueMonthly: true, joinDate: '2020-01-01' })).toBe(3);
    // Kuota ganjil dibulatkan ke bawah ke 0,5.
    expect(
      computeEntitlement({ ...base, annualQuota: 10, accrueMonthly: true, joinDate: '2020-01-01' }),
    ).toBe(2.5);
  });

  it('sisa = hak + carry-over + penyesuaian − terpakai − menunggu; carry-over dibatasi', () => {
    expect(
      availableLeave({ entitled: 12, carriedOver: 2, adjustment: -1, used: 3.5, pending: 1 }),
    ).toBe(8.5);
    expect(computeCarryOver(8, 6)).toBe(6);
    expect(computeCarryOver(-2, 6)).toBe(0);
    expect(computeCarryOver(2.7, 6)).toBe(2.5);
  });
});

describe('lembur', () => {
  it('interval melewati tengah malam', () => {
    const result = overtimeInterval('2027-01-08', '22:00', '01:30', 'Asia/Jakarta');
    expect(result.startAt.toISOString()).toBe('2027-01-08T15:00:00.000Z');
    expect(result.endAt.toISOString()).toBe('2027-01-08T18:30:00.000Z');
    expect(result.minutes).toBe(210);
  });

  it('terverifikasi = irisan dengan kehadiran, tanpa jam shift', () => {
    const at = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 8, h - 7, m));
    const shift = { start: at(8), end: at(17) };
    // Lembur 16:00–20:00, hadir 08:00–19:00 → 17:00–19:00 = 120 menit.
    expect(
      verifyOvertime({
        startAt: at(16),
        endAt: at(20),
        checkInAt: at(8),
        checkOutAt: at(19),
        shift,
      }),
    ).toBe(120);
    // Belum check-out → belum bisa diverifikasi.
    expect(
      verifyOvertime({ startAt: at(17), endAt: at(20), checkInAt: at(8), checkOutAt: null, shift }),
    ).toBeNull();
    // Tanpa shift (hari libur): seluruh irisan dihitung.
    expect(
      verifyOvertime({
        startAt: at(9),
        endAt: at(13),
        checkInAt: at(10),
        checkOutAt: at(15),
        shift: null,
      }),
    ).toBe(180);
  });
});

describe('skema pengajuan', () => {
  it('cuti setengah hari hanya satu tanggal, lintas tahun ditolak', () => {
    const base = { leaveTypeId: '0190a1f2-0000-7000-8000-000000000001', reason: 'Keperluan' };
    expect(
      createLeaveRequestSchema.safeParse({
        ...base,
        startDate: '2027-01-08',
        endDate: '2027-01-09',
        halfDay: 'true',
      }).success,
    ).toBe(false);
    expect(
      createLeaveRequestSchema.safeParse({
        ...base,
        startDate: '2027-12-30',
        endDate: '2028-01-02',
      }).success,
    ).toBe(false);
    expect(
      createLeaveRequestSchema.safeParse({
        ...base,
        startDate: '2027-01-08',
        endDate: '2027-01-08',
        halfDay: 'true',
      }).data?.halfDay,
    ).toBe(true);
  });

  it('koreksi wajib menyebut jam masuk atau pulang', () => {
    expect(
      createCorrectionSchema.safeParse({ workDate: '2027-01-08', reason: 'Lupa absen' }).success,
    ).toBe(false);
    expect(
      createCorrectionSchema.safeParse({
        workDate: '2027-01-08',
        checkIn: '08:01',
        checkOut: '',
        reason: 'Lupa absen',
      }).success,
    ).toBe(true);
  });
});
