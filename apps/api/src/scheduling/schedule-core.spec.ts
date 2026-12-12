import { describe, expect, it } from 'vitest';
import {
  type AssignmentInfo,
  planAssignmentOverride,
  resolveSchedule,
  type ResolveInput,
  type ShiftInfo,
  shiftForDate,
} from './schedule-core.js';

const shift = (
  code: string,
  start: string,
  end: string,
  extra: Partial<ShiftInfo> = {},
): ShiftInfo => {
  const toMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
  const startMinute = toMin(start);
  const endMinute = toMin(end);
  return {
    id: `shift-${code}`,
    code,
    name: code,
    startMinute,
    endMinute,
    crossesMidnight: endMinute <= startMinute,
    lateToleranceMin: 10,
    earlyCheckinMin: 60,
    breakMinutes: 60,
    color: null,
    ...extra,
  };
};

const REG = shift('REG', '08:00', '17:00');
const MALAM = shift('MALAM', '22:00', '06:00', { earlyCheckinMin: 30 });
const PAGI = shift('PAGI', '06:00', '14:00', { earlyCheckinMin: 30 });

/** Pola mingguan Senin–Jumat REG, anchor Senin 4 Jan 2027. */
const weekly: AssignmentInfo = {
  id: 'a-weekly',
  startDate: '2027-01-01',
  endDate: null,
  cycleAnchorDate: '2027-01-04',
  schedule: {
    id: 's-5hk',
    name: '5 HK',
    cycleDays: 7,
    days: [REG, REG, REG, REG, REG, null, null],
  },
};

/** Rotasi 4 hari: malam, malam, libur, libur. */
const rotation: AssignmentInfo = {
  id: 'a-rot',
  startDate: '2027-01-01',
  endDate: null,
  cycleAnchorDate: '2027-01-04',
  schedule: { id: 's-rot', name: 'Rotasi', cycleDays: 4, days: [MALAM, MALAM, null, null] },
};

const input = (at: string, extra: Partial<ResolveInput> = {}): ResolveInput => ({
  at: new Date(at),
  timeZone: 'Asia/Jakarta',
  assignments: [weekly],
  holidays: new Map(),
  remoteDates: new Set(),
  allowRemote: false,
  ...extra,
});

describe('shiftForDate', () => {
  it('pola mingguan memakai anchor (hari ke-0 = Senin)', () => {
    expect(shiftForDate([weekly], '2027-01-04').shift?.code).toBe('REG'); // Senin
    expect(shiftForDate([weekly], '2027-01-09').shift).toBeNull(); // Sabtu
    expect(shiftForDate([weekly], '2027-01-09').dayIndex).toBe(5);
  });

  it('pola rotasi & tanggal sebelum anchor', () => {
    expect(shiftForDate([rotation], '2027-01-05').shift?.code).toBe('MALAM');
    expect(shiftForDate([rotation], '2027-01-06').shift).toBeNull();
    expect(shiftForDate([rotation], '2027-01-08').shift?.code).toBe('MALAM'); // siklus berulang
    expect(shiftForDate([rotation], '2027-01-03').dayIndex).toBe(3); // sebelum anchor
  });

  it('tanpa penugasan / di luar rentang', () => {
    expect(shiftForDate([weekly], '2026-12-31').assignment).toBeNull();
    const ended = { ...weekly, endDate: '2027-01-05' };
    expect(shiftForDate([ended], '2027-01-06').assignment).toBeNull();
  });

  it('penugasan yang mulai paling akhir menang bila tumpang tindih', () => {
    const later = { ...rotation, startDate: '2027-01-05' };
    expect(shiftForDate([weekly, later], '2027-01-05').assignment?.id).toBe('a-rot');
    expect(shiftForDate([weekly, later], '2027-01-04').assignment?.id).toBe('a-weekly');
  });
});

describe('resolveSchedule — shift reguler', () => {
  it('check-in tepat waktu, terlambat, dan sebelum jendela dibuka', () => {
    // Senin 07:30 WIB = 00:30 UTC.
    const open = resolveSchedule(input('2027-01-04T00:30:00Z'));
    expect(open).toMatchObject({
      workDate: '2027-01-04',
      phase: 'CHECK_IN_OPEN',
      scheduledStart: '2027-01-04T01:00:00.000Z',
      lateAfter: '2027-01-04T01:10:00.000Z',
      scheduledEnd: '2027-01-04T10:00:00.000Z',
      earliestCheckIn: '2027-01-04T00:00:00.000Z',
    });
    expect(resolveSchedule(input('2027-01-04T02:00:00Z')).phase).toBe('IN_SHIFT');
    expect(resolveSchedule(input('2027-01-03T23:30:00Z')).phase).toBe('BEFORE_WINDOW'); // 06:30 WIB
  });

  it('hari libur pola (Sabtu) → NO_SHIFT', () => {
    const result = resolveSchedule(input('2027-01-09T03:00:00Z'));
    expect(result).toMatchObject({ phase: 'NO_SHIFT', isRestDay: true, shift: null });
  });

  it('hari libur nasional & izin remote ikut dilaporkan', () => {
    const result = resolveSchedule(
      input('2027-01-04T02:00:00Z', {
        holidays: new Map([['2027-01-04', { name: 'Libur X', type: 'NATIONAL' }]]),
        remoteDates: new Set(['2027-01-04']),
      }),
    );
    expect(result.holiday?.name).toBe('Libur X');
    expect(result.remote).toEqual({ allowed: true, reason: 'DATE' });
    expect(
      resolveSchedule(input('2027-01-04T02:00:00Z', { allowRemote: true })).remote.reason,
    ).toBe('EMPLOYEE');
  });
});

describe('resolveSchedule — lintas tengah malam', () => {
  const night = (at: string) => resolveSchedule(input(at, { assignments: [rotation] }));

  it('check-out 05:50 WIB dikaitkan ke tanggal kerja kemarin', () => {
    // Selasa 05:50 WIB = Senin 22:50 UTC; shift malam Senin 22:00 → Selasa 06:00.
    const result = night('2027-01-04T22:50:00Z');
    expect(result).toMatchObject({
      localDate: '2027-01-05',
      workDate: '2027-01-04',
      phase: 'IN_SHIFT',
      scheduledEnd: '2027-01-04T23:00:00.000Z',
    });
    expect(result.shift?.code).toBe('MALAM');
  });

  it('dini hari setelah shift malam selesai masih dalam masa toleransi check-out', () => {
    // Rabu 07:00 WIB: shift malam Selasa (hari ke-1) selesai Rabu 06:00; Rabu libur pola.
    const result = night('2027-01-06T00:00:00Z');
    expect(result).toMatchObject({ workDate: '2027-01-05', phase: 'AFTER_SHIFT' });
    // 11:00 WIB sudah lewat toleransi 4 jam → tanggal lokal, tanpa shift.
    expect(night('2027-01-06T04:00:00Z')).toMatchObject({
      workDate: '2027-01-06',
      phase: 'NO_SHIFT',
    });
  });

  it('jam 23:00 WIB di tengah shift malam & 03:00 WIB keesokan harinya → tanggal kerja yang sama', () => {
    const start = night('2027-01-04T16:00:00Z'); // Senin 23:00 WIB
    const middle = night('2027-01-04T20:00:00Z'); // Selasa 03:00 WIB
    expect(start).toMatchObject({ workDate: '2027-01-04', phase: 'IN_SHIFT' });
    expect(middle).toMatchObject({
      workDate: '2027-01-04',
      phase: 'IN_SHIFT',
      localDate: '2027-01-05',
    });
    expect(middle.scheduledEnd).toBe('2027-01-04T23:00:00.000Z');
  });

  it('shift malam diikuti shift pagi yang beririsan → pilih shift yang lebih baru', () => {
    const mixed: AssignmentInfo = {
      ...weekly,
      schedule: { ...weekly.schedule, days: [MALAM, PAGI, PAGI, PAGI, PAGI, null, null] },
    };
    // Selasa 05:45 WIB: shift malam Senin belum selesai, shift pagi Selasa sudah buka (05:30).
    const result = resolveSchedule(input('2027-01-04T22:45:00Z', { assignments: [mixed] }));
    expect(result).toMatchObject({ workDate: '2027-01-05', phase: 'CHECK_IN_OPEN' });
    expect(result.shift?.code).toBe('PAGI');
  });

  it('check-in sebelum tengah malam untuk shift yang mulai 00:30 → tanggal kerja besok', () => {
    const dawn = shift('DINI', '00:30', '08:30', { earlyCheckinMin: 60 });
    const daily: AssignmentInfo = {
      ...weekly,
      schedule: { id: 's-dini', name: 'Dini', cycleDays: 1, days: [dawn] },
    };
    // Senin 23:45 WIB.
    const result = resolveSchedule(input('2027-01-04T16:45:00Z', { assignments: [daily] }));
    expect(result).toMatchObject({
      localDate: '2027-01-04',
      workDate: '2027-01-05',
      phase: 'CHECK_IN_OPEN',
    });
  });
});

describe('resolveSchedule — zona waktu', () => {
  it('instant yang sama menghasilkan tanggal kerja berbeda di WIB dan WIT', () => {
    // 2027-01-04 16:30 UTC = 23:30 WIB (Senin) = 01:30 WIT (Selasa).
    const at = '2027-01-04T16:30:00Z';
    const wib = resolveSchedule(input(at));
    const wit = resolveSchedule(input(at, { timeZone: 'Asia/Jayapura' }));
    expect(wib.localDate).toBe('2027-01-04');
    expect(wit.localDate).toBe('2027-01-05');
    // Jam masuk REG 08:00 WIT = 23:00 UTC hari sebelumnya.
    expect(
      resolveSchedule(input('2027-01-05T00:00:00Z', { timeZone: 'Asia/Jayapura' })),
    ).toMatchObject({
      workDate: '2027-01-05',
      scheduledStart: '2027-01-04T23:00:00.000Z',
      phase: 'IN_SHIFT',
    });
  });
});

describe('planAssignmentOverride', () => {
  const rec = (id: string, startDate: string, endDate: string | null) => ({
    id,
    startDate,
    endDate,
  });

  it('memotong, menggeser, membelah, dan menghapus penugasan lama', () => {
    const ops = planAssignmentOverride(
      [
        rec('head', '2027-01-01', null), // berlanjut melewati rentang baru → dibelah
        rec('inside', '2027-02-05', '2027-02-10'), // di dalam → dihapus
        rec('before', '2026-01-01', '2026-12-31'), // tidak beririsan
      ],
      '2027-02-01',
      '2027-02-28',
    );
    expect(ops).toEqual([
      { kind: 'split', id: 'head', endDate: '2027-01-31', tailStart: '2027-03-01', tailEnd: null },
      { kind: 'delete', id: 'inside' },
    ]);
  });

  it('penugasan baru tanpa batas memotong ekor penugasan lama', () => {
    expect(
      planAssignmentOverride(
        [rec('old', '2027-01-01', null), rec('future', '2027-03-01', '2027-03-31')],
        '2027-02-01',
        null,
      ),
    ).toEqual([
      { kind: 'update', id: 'old', endDate: '2027-01-31' },
      { kind: 'delete', id: 'future' },
    ]);
  });

  it('penugasan lama yang mulai di dalam rentang baru digeser ke setelahnya', () => {
    expect(
      planAssignmentOverride([rec('late', '2027-02-10', '2027-04-30')], '2027-02-01', '2027-02-28'),
    ).toEqual([{ kind: 'update', id: 'late', startDate: '2027-03-01' }]);
  });
});
