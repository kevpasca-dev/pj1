import { describe, expect, it } from 'vitest';
import {
  computeRecap,
  datesBetween,
  type DayRecord,
  dailyState,
  sumRecaps,
} from './report-core.js';

const day = (status: string, extra: Partial<DayRecord> = {}): DayRecord => ({
  status,
  checkedIn: ['PRESENT', 'LATE', 'EARLY_LEAVE', 'FORGOT_CHECKOUT'].includes(status),
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  workMinutes: status === 'PRESENT' || status === 'LATE' ? 480 : 0,
  ...extra,
});
// Senin–Jumat kerja (1–5 Des 2025 = Senin–Jumat), 6–7 akhir pekan, 3 Des libur.
const weekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d >= 1 && d <= 5 && date !== '2025-12-03';
};

describe('rekap kehadiran', () => {
  it('menghitung hadir, terlambat, cuti, alpa tercatat & tanpa catatan', () => {
    const recap = computeRecap({
      from: '2025-12-01',
      to: '2025-12-07',
      today: '2025-12-10',
      joinDate: '2024-01-01',
      isWorkingDay: weekday,
      days: new Map([
        ['2025-12-01', day('LATE', { lateMinutes: 15 })],
        ['2025-12-02', day('PRESENT', { earlyLeaveMinutes: 30 })],
        ['2025-12-04', day('SICK')],
      ]),
      overtime: { minutes: 120, verifiedMinutes: 90 },
    });
    expect(recap).toMatchObject({
      workingDays: 4,
      elapsedWorkingDays: 4,
      present: 2,
      late: 1,
      lateMinutes: 15,
      earlyLeave: 1,
      earlyLeaveMinutes: 30,
      sick: 1,
      absent: 1,
      absentUnrecorded: 1,
      workMinutes: 960,
      overtimeMinutes: 120,
      overtimeVerifiedMinutes: 90,
    });
    // 2 hadir dari (4 hari kerja − 1 sakit).
    expect(recap.attendanceRate).toBeCloseTo(66.7);
  });

  it('hari sebelum tanggal masuk & hari mendatang tidak dihitung alpa', () => {
    const recap = computeRecap({
      from: '2025-12-01',
      to: '2025-12-05',
      today: '2025-12-04',
      joinDate: '2025-12-02',
      isWorkingDay: weekday,
      days: new Map(),
    });
    expect(recap).toMatchObject({ workingDays: 3, elapsedWorkingDays: 2, absent: 1 });
    expect(recap.attendanceRate).toBe(0);
  });

  it('total menjumlahkan & menghitung ulang persentase', () => {
    const a = computeRecap({
      from: '2025-12-01',
      to: '2025-12-02',
      today: '2025-12-10',
      joinDate: '2024-01-01',
      isWorkingDay: weekday,
      days: new Map([
        ['2025-12-01', day('PRESENT')],
        ['2025-12-02', day('PRESENT')],
      ]),
    });
    const b = computeRecap({
      from: '2025-12-01',
      to: '2025-12-02',
      today: '2025-12-10',
      joinDate: '2024-01-01',
      isWorkingDay: weekday,
      days: new Map([['2025-12-01', day('PRESENT')]]),
    });
    const total = sumRecaps([a, b]);
    expect(total.present).toBe(3);
    expect(total.workingDays).toBe(4);
    expect(total.attendanceRate).toBe(75);
  });

  it('datesBetween', () => {
    expect(datesBetween('2025-12-30', '2026-01-02')).toEqual([
      '2025-12-30',
      '2025-12-31',
      '2026-01-01',
      '2026-01-02',
    ]);
  });
});

describe('status harian', () => {
  it('memetakan catatan & jadwal', () => {
    expect(
      dailyState({
        day: day('LATE', { lateMinutes: 5 }),
        working: true,
        started: true,
        past: false,
      }),
    ).toBe('LATE');
    expect(dailyState({ day: day('LEAVE'), working: true, started: true, past: true })).toBe(
      'EXCUSED',
    );
    expect(dailyState({ day: undefined, working: true, started: true, past: false })).toBe(
      'NOT_CHECKED_IN',
    );
    expect(dailyState({ day: undefined, working: true, started: false, past: false })).toBe('OFF');
    expect(dailyState({ day: undefined, working: true, started: true, past: true })).toBe('ABSENT');
    expect(dailyState({ day: undefined, working: false, started: false, past: true })).toBe('OFF');
  });
});
