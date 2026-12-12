import { addDays, dateRange, weekdayIndex, zonedTimeToUtc } from '@hris/shared';
import {
  assignmentForDate,
  type AssignmentInfo,
  shiftForDate,
} from '../scheduling/schedule-core.js';

// ----------------------------------------------------------------- Cuti (T-07.03)

export interface LeaveDaysInput {
  startDate: string;
  endDate: string;
  halfDay: boolean;
  /** Penugasan jadwal karyawan yang beririsan dengan rentang. */
  assignments: readonly AssignmentInfo[];
  /** Tanggal libur perusahaan ("YYYY-MM-DD"). */
  holidays: ReadonlySet<string>;
}

export interface LeaveDaysResult {
  /** Tanggal kerja yang dipotong cuti. */
  dates: string[];
  /** Tanggal yang tidak dihitung beserta alasannya. */
  skipped: { date: string; reason: 'HOLIDAY' | 'DAY_OFF' | 'WEEKEND' }[];
  totalDays: number;
}

/**
 * Hari kerja efektif sebuah pengajuan cuti:
 * - Hari libur perusahaan tidak dihitung.
 * - Bila ada jadwal pada tanggal itu: hanya hari ber-shift yang dihitung (hari off tidak).
 * - Tanpa jadwal: Senin–Jumat dihitung, Sabtu–Minggu tidak.
 * - Setengah hari = 0,5 (hanya untuk satu tanggal yang merupakan hari kerja).
 */
export function computeLeaveDays(input: LeaveDaysInput): LeaveDaysResult {
  const dates: string[] = [];
  const skipped: LeaveDaysResult['skipped'] = [];
  for (const date of dateRange(input.startDate, input.endDate)) {
    if (input.holidays.has(date)) {
      skipped.push({ date, reason: 'HOLIDAY' });
      continue;
    }
    if (assignmentForDate(input.assignments, date)) {
      if (shiftForDate(input.assignments, date).shift) dates.push(date);
      else skipped.push({ date, reason: 'DAY_OFF' });
      continue;
    }
    if (weekdayIndex(date) >= 5) skipped.push({ date, reason: 'WEEKEND' });
    else dates.push(date);
  }
  const totalDays = input.halfDay ? (dates.length ? 0.5 : 0) : dates.length;
  return { dates, skipped, totalDays };
}

/** Dua rentang tanggal inklusif saling beririsan. */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

// ----------------------------------------------------------------- Lembur (T-07.06)

/** "HH:MM" → menit sejak tengah malam. */
export function clockMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/** Interval lembur (UTC) dari tanggal kerja + jam lokal; jam selesai ≤ jam mulai = esok hari. */
export function overtimeInterval(
  workDate: string,
  startTime: string,
  endTime: string,
  timeZone: string,
): { startAt: Date; endAt: Date; minutes: number } {
  const startMin = clockMinutes(startTime);
  const endMin = clockMinutes(endTime);
  const startAt = zonedTimeToUtc(workDate, startMin, timeZone);
  const endAt = zonedTimeToUtc(
    endMin > startMin ? workDate : addDays(workDate, 1),
    endMin,
    timeZone,
  );
  return { startAt, endAt, minutes: Math.round((endAt.getTime() - startAt.getTime()) / 60_000) };
}

export function overlapMinutes(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): number {
  const start = Math.max(aStart.getTime(), bStart.getTime());
  const end = Math.min(aEnd.getTime(), bEnd.getTime());
  return Math.max(0, Math.floor((end - start) / 60_000));
}

/**
 * Menit lembur terverifikasi = irisan interval lembur dengan kehadiran aktual (check-in s.d.
 * check-out), dikurangi bagian yang jatuh di dalam jam shift (jam shift bukan lembur).
 * Null bila belum bisa diverifikasi (belum check-out).
 */
export function verifyOvertime(input: {
  startAt: Date;
  endAt: Date;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  shift: { start: Date; end: Date } | null;
}): number | null {
  if (!input.checkInAt || !input.checkOutAt) return null;
  const present = overlapMinutes(input.startAt, input.endAt, input.checkInAt, input.checkOutAt);
  if (!input.shift || present === 0) return present;
  // Bagian lembur yang hadir sekaligus berada di dalam jam shift.
  const presentStart = new Date(Math.max(input.startAt.getTime(), input.checkInAt.getTime()));
  const presentEnd = new Date(Math.min(input.endAt.getTime(), input.checkOutAt.getTime()));
  const insideShift = overlapMinutes(presentStart, presentEnd, input.shift.start, input.shift.end);
  return Math.max(0, present - insideShift);
}
