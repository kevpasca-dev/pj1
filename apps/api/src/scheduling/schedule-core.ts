/**
 * Logika jadwal murni (tanpa database) — mudah diuji:
 * - `shiftForDate`        : shift seorang karyawan pada tanggal kerja tertentu.
 * - `resolveSchedule`     : tanggal kerja & shift untuk sebuah instant (T-04.06).
 * - `planAssignmentOverride`: cara menimpa penugasan lama oleh penugasan baru (T-04.05).
 */
import {
  addDays,
  diffDays,
  positiveMod,
  shiftDurationMinutes,
  zonedDateTime,
  zonedTimeToUtc,
} from '@hris/shared';

export interface ShiftInfo {
  id: string;
  code: string;
  name: string;
  startMinute: number;
  endMinute: number;
  crossesMidnight: boolean;
  lateToleranceMin: number;
  earlyCheckinMin: number;
  breakMinutes: number;
  color: string | null;
}

export interface AssignmentInfo {
  id: string;
  startDate: string;
  /** Null = tanpa batas. */
  endDate: string | null;
  cycleAnchorDate: string;
  schedule: {
    id: string;
    name: string;
    cycleDays: number;
    /** Indeks = hari dalam siklus; null = libur. */
    days: (ShiftInfo | null)[];
  };
}

export interface DayShift {
  date: string;
  assignment: AssignmentInfo | null;
  dayIndex: number | null;
  shift: ShiftInfo | null;
}

/** Penugasan yang berlaku pada tanggal itu (bila tumpang tindih: yang mulai paling akhir). */
export function assignmentForDate(
  assignments: readonly AssignmentInfo[],
  date: string,
): AssignmentInfo | null {
  let best: AssignmentInfo | null = null;
  for (const a of assignments) {
    if (a.startDate > date || (a.endDate !== null && a.endDate < date)) continue;
    if (!best || a.startDate > best.startDate) best = a;
  }
  return best;
}

export function shiftForDate(assignments: readonly AssignmentInfo[], date: string): DayShift {
  const assignment = assignmentForDate(assignments, date);
  if (!assignment) return { date, assignment: null, dayIndex: null, shift: null };
  const cycle = Math.max(1, assignment.schedule.cycleDays);
  const dayIndex = positiveMod(diffDays(date, assignment.cycleAnchorDate), cycle);
  return { date, assignment, dayIndex, shift: assignment.schedule.days[dayIndex] ?? null };
}

/** Batas waktu sebuah shift pada tanggal kerja tertentu (UTC). */
export interface ShiftWindow {
  workDate: string;
  shift: ShiftInfo;
  /** Paling awal boleh check-in. */
  earliestCheckIn: Date;
  start: Date;
  /** Check-in setelah waktu ini dihitung terlambat. */
  lateAfter: Date;
  end: Date;
}

export function shiftWindow(workDate: string, shift: ShiftInfo, timeZone: string): ShiftWindow {
  const duration = shiftDurationMinutes(shift.startMinute, shift.endMinute);
  const start = zonedTimeToUtc(workDate, shift.startMinute, timeZone);
  return {
    workDate,
    shift,
    earliestCheckIn: new Date(start.getTime() - shift.earlyCheckinMin * 60_000),
    start,
    lateAfter: new Date(start.getTime() + shift.lateToleranceMin * 60_000),
    end: zonedTimeToUtc(workDate, shift.startMinute + duration, timeZone),
  };
}

/** Setelah jam pulang, absen masih dikaitkan ke shift ini selama rentang ini (check-out terlambat). */
export const CHECKOUT_GRACE_MIN = 240;

export type SchedulePhase =
  /** Ada shift hari ini tetapi belum waktunya check-in. */
  | 'BEFORE_WINDOW'
  /** Sudah boleh check-in, shift belum mulai. */
  | 'CHECK_IN_OPEN'
  | 'IN_SHIFT'
  /** Shift selesai (masih dalam masa toleransi check-out atau sesudahnya). */
  | 'AFTER_SHIFT'
  /** Tidak ada shift (hari libur pola/tanpa penugasan). */
  | 'NO_SHIFT';

export interface HolidayInfo {
  name: string;
  type: string;
}

export interface ResolveInput {
  at: Date;
  timeZone: string;
  assignments: readonly AssignmentInfo[];
  /** Kunci: tanggal YYYY-MM-DD. */
  holidays: ReadonlyMap<string, HolidayInfo>;
  /** Tanggal dengan izin WFH/remote khusus. */
  remoteDates: ReadonlySet<string>;
  /** Karyawan boleh remote setiap hari (Employee.allowRemote). */
  allowRemote: boolean;
}

export interface ScheduleResolution {
  at: string;
  timeZone: string;
  /** Tanggal kalender lokal saat `at`. */
  localDate: string;
  /** Tanggal kerja tempat absen dikaitkan (bisa = kemarin untuk shift malam). */
  workDate: string;
  phase: SchedulePhase;
  hasAssignment: boolean;
  assignmentId: string | null;
  schedule: { id: string; name: string } | null;
  shift: ShiftInfo | null;
  earliestCheckIn: string | null;
  scheduledStart: string | null;
  lateAfter: string | null;
  scheduledEnd: string | null;
  /** Hari tanpa shift menurut pola/penugasan. */
  isRestDay: boolean;
  holiday: HolidayInfo | null;
  remote: { allowed: boolean; reason: 'EMPLOYEE' | 'DATE' | null };
}

function phaseFor(at: Date, window: ShiftWindow): SchedulePhase {
  if (at < window.earliestCheckIn) return 'BEFORE_WINDOW';
  if (at < window.start) return 'CHECK_IN_OPEN';
  if (at <= window.end) return 'IN_SHIFT';
  return 'AFTER_SHIFT';
}

/**
 * Tentukan tanggal kerja & shift untuk sebuah instant (T-04.06).
 *
 * Kandidat: shift kemarin (shift malam yang belum selesai), hari ini, dan besok
 * (check-in awal sebelum tengah malam untuk shift yang mulai dini hari). Urutan pilihan:
 * 1. Instant di dalam jendela inti [paling awal check-in, jam pulang]. Bila dua shift
 *    beririsan, pilih shift yang lebih baru (check-out shift lama ditangani sesi absen terbuka).
 * 2. Instant di masa toleransi check-out (≤ CHECKOUT_GRACE_MIN setelah jam pulang).
 * 3. Selain itu: tanggal kerja = tanggal lokal, dengan shift hari itu (bila ada).
 */
export function resolveSchedule(input: ResolveInput): ScheduleResolution {
  const { at, timeZone } = input;
  const localDate = zonedDateTime(at, timeZone).date;

  const windows: ShiftWindow[] = [];
  const dayShifts = new Map<string, DayShift>();
  for (const offset of [-1, 0, 1]) {
    const date = addDays(localDate, offset);
    const day = shiftForDate(input.assignments, date);
    dayShifts.set(date, day);
    if (day.shift) windows.push(shiftWindow(date, day.shift, timeZone));
  }

  const graceMs = CHECKOUT_GRACE_MIN * 60_000;
  const core = windows.filter((w) => at >= w.earliestCheckIn && at <= w.end);
  const grace = windows.filter((w) => at > w.end && at.getTime() <= w.end.getTime() + graceMs);
  const latest = (list: ShiftWindow[]) =>
    list.reduce((a, b) => (b.earliestCheckIn > a.earliestCheckIn ? b : a));

  const chosen = core.length ? latest(core) : grace.length ? latest(grace) : null;
  const workDate = chosen?.workDate ?? localDate;
  const day = dayShifts.get(workDate)!;
  const window =
    chosen ?? (day.shift ? (windows.find((w) => w.workDate === workDate) ?? null) : null);

  const remoteDate = input.remoteDates.has(workDate);
  return {
    at: at.toISOString(),
    timeZone,
    localDate,
    workDate,
    phase: window ? phaseFor(at, window) : 'NO_SHIFT',
    hasAssignment: day.assignment !== null,
    assignmentId: day.assignment?.id ?? null,
    schedule: day.assignment
      ? { id: day.assignment.schedule.id, name: day.assignment.schedule.name }
      : null,
    shift: window?.shift ?? null,
    earliestCheckIn: window?.earliestCheckIn.toISOString() ?? null,
    scheduledStart: window?.start.toISOString() ?? null,
    lateAfter: window?.lateAfter.toISOString() ?? null,
    scheduledEnd: window?.end.toISOString() ?? null,
    isRestDay: !day.shift,
    holiday: input.holidays.get(workDate) ?? null,
    remote: {
      allowed: input.allowRemote || remoteDate,
      reason: input.allowRemote ? 'EMPLOYEE' : remoteDate ? 'DATE' : null,
    },
  };
}

// ----------------------------------------------------------------- Penimpaan penugasan

export interface DateRangeRecord {
  id: string;
  startDate: string;
  endDate: string | null;
}

export type AssignmentOp =
  | { kind: 'delete'; id: string }
  | { kind: 'update'; id: string; startDate?: string; endDate?: string }
  /** Potong bagian awal (endDate baru) dan buat salinan untuk bagian akhir. */
  | { kind: 'split'; id: string; endDate: string; tailStart: string; tailEnd: string | null };

/**
 * Penugasan baru [start, end] menimpa penugasan lama karyawan yang beririsan:
 * bagian lama di luar rentang baru dipertahankan, bagian di dalamnya dibuang.
 */
export function planAssignmentOverride(
  existing: readonly DateRangeRecord[],
  start: string,
  end: string | null,
): AssignmentOp[] {
  const ops: AssignmentOp[] = [];
  for (const e of existing) {
    const overlaps =
      (end === null || e.startDate <= end) && (e.endDate === null || e.endDate >= start);
    if (!overlaps) continue;
    const keepsHead = e.startDate < start;
    const keepsTail = end !== null && (e.endDate === null || e.endDate > end);
    if (keepsHead && keepsTail) {
      ops.push({
        kind: 'split',
        id: e.id,
        endDate: addDays(start, -1),
        tailStart: addDays(end, 1),
        tailEnd: e.endDate,
      });
    } else if (keepsHead) {
      ops.push({ kind: 'update', id: e.id, endDate: addDays(start, -1) });
    } else if (keepsTail) {
      ops.push({ kind: 'update', id: e.id, startDate: addDays(end, 1) });
    } else {
      ops.push({ kind: 'delete', id: e.id });
    }
  }
  return ops;
}
