import { addDays, diffDays, EXCUSED_STATUSES } from '@hris/shared';

/** Satu baris absensi harian (bentuk ringkas untuk agregasi). */
export interface DayRecord {
  status: string;
  checkedIn: boolean;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workMinutes: number;
}

export interface RecapInput {
  from: string;
  to: string;
  /** Hari ini (zona waktu perusahaan): hari terjadwal setelahnya tidak dihitung alpa. */
  today: string;
  joinDate: string;
  /** Apakah tanggal itu hari kerja terjadwal (punya shift & bukan hari libur). */
  isWorkingDay: (date: string) => boolean;
  days: Map<string, DayRecord>;
  overtime?: { minutes: number; verifiedMinutes: number };
}

export interface RecapRow {
  workingDays: number;
  /** Hari kerja yang sudah lewat/hari ini (dasar persentase). */
  elapsedWorkingDays: number;
  present: number;
  late: number;
  lateMinutes: number;
  earlyLeave: number;
  earlyLeaveMinutes: number;
  absent: number;
  /** Bagian dari `absent`: hari kerja lewat tanpa catatan absensi sama sekali. */
  absentUnrecorded: number;
  leave: number;
  permit: number;
  sick: number;
  businessTrip: number;
  forgotCheckout: number;
  workMinutes: number;
  overtimeMinutes: number;
  overtimeVerifiedMinutes: number;
  /** Persentase hadir terhadap hari kerja lewat dikurangi izin/cuti (null bila tidak ada). */
  attendanceRate: number | null;
}

const EXCUSED = new Set<string>(EXCUSED_STATUSES);

export function emptyRecap(): RecapRow {
  return {
    workingDays: 0,
    elapsedWorkingDays: 0,
    present: 0,
    late: 0,
    lateMinutes: 0,
    earlyLeave: 0,
    earlyLeaveMinutes: 0,
    absent: 0,
    absentUnrecorded: 0,
    leave: 0,
    permit: 0,
    sick: 0,
    businessTrip: 0,
    forgotCheckout: 0,
    workMinutes: 0,
    overtimeMinutes: 0,
    overtimeVerifiedMinutes: 0,
    attendanceRate: null,
  };
}

/** Tanggal-tanggal dalam rentang [from, to]. */
export function datesBetween(from: string, to: string): string[] {
  const n = diffDays(to, from);
  return Array.from({ length: Math.max(0, n + 1) }, (_, i) => addDays(from, i));
}

/**
 * Rekap kehadiran satu karyawan dalam satu periode (FR-RPT-01). Hari kerja = hari terjadwal
 * sejak tanggal masuk; alpa = status TIDAK_HADIR + hari kerja yang sudah lewat tanpa catatan.
 */
export function computeRecap(input: RecapInput): RecapRow {
  const row = emptyRecap();
  const start = input.from > input.joinDate ? input.from : input.joinDate;
  let excusedElapsed = 0;
  for (const date of datesBetween(start, input.to)) {
    const working = input.isWorkingDay(date);
    const elapsed = date <= input.today;
    if (working) {
      row.workingDays++;
      if (elapsed) row.elapsedWorkingDays++;
    }
    const day = input.days.get(date);
    if (!day) {
      if (working && date < input.today) {
        row.absent++;
        row.absentUnrecorded++;
      }
      continue;
    }
    if (day.checkedIn) row.present++;
    if (day.lateMinutes > 0) {
      row.late++;
      row.lateMinutes += day.lateMinutes;
    }
    if (day.earlyLeaveMinutes > 0) {
      row.earlyLeave++;
      row.earlyLeaveMinutes += day.earlyLeaveMinutes;
    }
    row.workMinutes += day.workMinutes;
    switch (day.status) {
      case 'ABSENT':
        row.absent++;
        break;
      case 'LEAVE':
        row.leave++;
        break;
      case 'PERMIT':
        row.permit++;
        break;
      case 'SICK':
        row.sick++;
        break;
      case 'BUSINESS_TRIP':
        row.businessTrip++;
        break;
      case 'FORGOT_CHECKOUT':
        row.forgotCheckout++;
        break;
    }
    if (EXCUSED.has(day.status) && working && elapsed) excusedElapsed++;
  }
  row.overtimeMinutes = input.overtime?.minutes ?? 0;
  row.overtimeVerifiedMinutes = input.overtime?.verifiedMinutes ?? 0;
  const base = row.elapsedWorkingDays - excusedElapsed;
  row.attendanceRate =
    base > 0 ? Math.min(100, Math.round((row.present / base) * 1000) / 10) : null;
  return row;
}

/** Jumlahkan beberapa rekap (baris total). */
export function sumRecaps(rows: RecapRow[]): RecapRow {
  const total = emptyRecap();
  let base = 0;
  for (const r of rows) {
    for (const key of Object.keys(total) as (keyof RecapRow)[]) {
      if (key === 'attendanceRate') continue;
      (total[key] as number) += r[key] as number;
    }
    if (r.attendanceRate !== null && r.present > 0) base += (r.present * 100) / r.attendanceRate;
  }
  total.attendanceRate =
    base > 0 ? Math.min(100, Math.round((total.present / base) * 1000) / 10) : null;
  return total;
}

/** Status harian turunan untuk laporan harian (T-09.06). */
export type DailyState =
  | 'PRESENT'
  | 'LATE'
  | 'EARLY_LEAVE'
  | 'FORGOT_CHECKOUT'
  | 'ABSENT'
  | 'EXCUSED'
  | 'NOT_CHECKED_IN'
  | 'OFF';

export function dailyState(input: {
  day: DayRecord | undefined;
  working: boolean;
  /** Shift sudah mulai (untuk membedakan "belum absen" dan "belum waktunya"). */
  started: boolean;
  past: boolean;
}): DailyState {
  const { day } = input;
  if (day) {
    if (EXCUSED.has(day.status)) return 'EXCUSED';
    if (day.status === 'ABSENT') return 'ABSENT';
    if (day.checkedIn) {
      if (day.status === 'FORGOT_CHECKOUT') return 'FORGOT_CHECKOUT';
      if (day.lateMinutes > 0) return 'LATE';
      if (day.earlyLeaveMinutes > 0) return 'EARLY_LEAVE';
      return 'PRESENT';
    }
  }
  if (!input.working) return 'OFF';
  if (input.past) return 'ABSENT';
  return input.started ? 'NOT_CHECKED_IN' : 'OFF';
}

export const DAILY_STATE_LABEL: Record<DailyState, string> = {
  PRESENT: 'Hadir',
  LATE: 'Terlambat',
  EARLY_LEAVE: 'Pulang cepat',
  FORGOT_CHECKOUT: 'Lupa check-out',
  ABSENT: 'Tidak hadir',
  EXCUSED: 'Cuti/izin',
  NOT_CHECKED_IN: 'Belum absen',
  OFF: 'Tidak terjadwal',
};
