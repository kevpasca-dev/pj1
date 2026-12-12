import type { AttendanceStatus } from '@hris/database';

/** Jadwal yang berlaku pada tanggal kerja (dari ScheduleResolver). */
export interface ShiftTimes {
  scheduledStart: Date | null;
  lateAfter: Date | null;
  scheduledEnd: Date | null;
  breakMinutes: number;
}

export interface AttendanceTimes {
  checkInAt: Date;
  checkOutAt: Date | null;
}

export interface AttendanceComputation {
  status: Extract<AttendanceStatus, 'PRESENT' | 'LATE' | 'EARLY_LEAVE'>;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workMinutes: number;
  overtimeMinutes: number;
}

/** Istirahat dipotong dari durasi kerja bila hadir minimal selama ini. */
export const BREAK_DEDUCTION_MIN_WORK = 6 * 60;

const minutesBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;

/**
 * Status & durasi absensi (T-06.06).
 * - Terlambat: check-in setelah batas toleransi; menit dihitung dari jam masuk shift.
 * - Pulang cepat: check-out sebelum jam pulang shift.
 * - Durasi kerja: check-out − check-in, dipotong istirahat bila ≥ 6 jam.
 * - Lembur (informasi): menit setelah jam pulang; lembur resmi lewat pengajuan (Fase 7).
 * Tanpa shift (hari libur/tanpa jadwal) selalu HADIR; penandanya disimpan sebagai flag.
 */
export function computeAttendance(
  times: AttendanceTimes,
  shift: ShiftTimes | null,
): AttendanceComputation {
  const { checkInAt, checkOutAt } = times;
  const lateMinutes =
    shift?.scheduledStart && shift.lateAfter && checkInAt > shift.lateAfter
      ? Math.ceil(minutesBetween(shift.scheduledStart, checkInAt))
      : 0;
  const earlyLeaveMinutes =
    checkOutAt && shift?.scheduledEnd && checkOutAt < shift.scheduledEnd
      ? Math.ceil(minutesBetween(checkOutAt, shift.scheduledEnd))
      : 0;
  let workMinutes = 0;
  if (checkOutAt) {
    const raw = Math.max(0, Math.floor(minutesBetween(checkInAt, checkOutAt)));
    const breakMinutes = shift?.breakMinutes ?? 0;
    workMinutes = raw >= BREAK_DEDUCTION_MIN_WORK ? Math.max(0, raw - breakMinutes) : raw;
  }
  const overtimeMinutes =
    checkOutAt && shift?.scheduledEnd && checkOutAt > shift.scheduledEnd
      ? Math.floor(minutesBetween(shift.scheduledEnd, checkOutAt))
      : 0;
  return {
    status: lateMinutes > 0 ? 'LATE' : earlyLeaveMinutes > 0 ? 'EARLY_LEAVE' : 'PRESENT',
    lateMinutes,
    earlyLeaveMinutes,
    workMinutes,
    overtimeMinutes,
  };
}
