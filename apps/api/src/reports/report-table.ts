import {
  ATTENDANCE_STATUS_LABEL,
  type AttendanceStatus,
  formatDuration,
  REPORT_TYPE_LABEL,
  type ReportType,
} from '@hris/shared';
import type { RecapRow } from './report-core.js';

export type CellValue = string | number | null;

export interface ReportColumn {
  key: string;
  header: string;
  /** Lebar relatif (≈ karakter). */
  width: number;
  align?: 'left' | 'right' | 'center';
  /** "minutes" ditulis sebagai angka menit di Excel dan "1j 05m" di PDF. */
  kind?: 'text' | 'number' | 'percent' | 'minutes';
}

/** Tabel laporan netral-format: dipakai pembuat Excel & PDF. */
export interface ReportTable {
  type: ReportType;
  title: string;
  subtitle: string[];
  columns: ReportColumn[];
  rows: Record<string, CellValue>[];
  totals?: Record<string, CellValue>;
  notes?: string[];
}

const clock = (iso: string | null, timeZone: string) =>
  iso
    ? new Intl.DateTimeFormat('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone,
      })
        .format(new Date(iso))
        .replace('.', ':')
    : null;

const dateTime = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  })
    .format(new Date(iso))
    .replace(/\./g, ':');

const longDate = (date: string) =>
  new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));

export const periodLabel = (from: string, to: string) =>
  from === to ? longDate(from) : `${longDate(from)} – ${longDate(to)}`;

/** Teks sel untuk tampilan (PDF). */
export function displayCell(column: ReportColumn, value: CellValue): string {
  if (value === null || value === undefined || value === '') return '—';
  if (column.kind === 'minutes' && typeof value === 'number')
    return value ? formatDuration(value) : '0';
  if (column.kind === 'percent' && typeof value === 'number')
    return `${value.toLocaleString('id-ID')}%`;
  if (typeof value === 'number') return value.toLocaleString('id-ID');
  return value;
}

const EMPLOYEE_COLUMNS: ReportColumn[] = [
  { key: 'no', header: 'No', width: 4, align: 'right', kind: 'number' },
  { key: 'employeeNo', header: 'NIK', width: 10 },
  { key: 'fullName', header: 'Nama', width: 22 },
  { key: 'department', header: 'Departemen', width: 14 },
];

interface EmployeeRefLike {
  employeeNo: string;
  fullName: string;
  department: string | null;
}

const employeeCells = (e: EmployeeRefLike, index: number) => ({
  no: index + 1,
  employeeNo: e.employeeNo,
  fullName: e.fullName,
  department: e.department,
});

const header = (
  type: ReportType,
  company: string,
  period: string,
  generatedAt: Date,
  timeZone: string,
) => ({
  type,
  title: REPORT_TYPE_LABEL[type],
  subtitle: [
    company,
    `Periode: ${period}`,
    `Dibuat: ${dateTime(generatedAt.toISOString(), timeZone)} (${timeZone})`,
  ],
});

export interface DailyExportRow {
  employee: EmployeeRefLike;
  shift: { code: string } | null;
  stateLabel: string;
  status: string | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workMinutes: number;
  source: string | null;
  isRemote: boolean;
}

export function dailyTable(input: {
  company: string;
  timeZone: string;
  date: string;
  generatedAt: Date;
  rows: DailyExportRow[];
  summary: Record<string, number>;
}): ReportTable {
  return {
    ...header(
      'DAILY',
      input.company,
      periodLabel(input.date, input.date),
      input.generatedAt,
      input.timeZone,
    ),
    columns: [
      ...EMPLOYEE_COLUMNS,
      { key: 'shift', header: 'Shift', width: 7 },
      { key: 'state', header: 'Keterangan', width: 13 },
      { key: 'checkIn', header: 'Masuk', width: 7, align: 'center' },
      { key: 'checkOut', header: 'Pulang', width: 7, align: 'center' },
      { key: 'late', header: 'Terlambat', width: 9, align: 'right', kind: 'minutes' },
      { key: 'early', header: 'Pulang cepat', width: 9, align: 'right', kind: 'minutes' },
      { key: 'work', header: 'Jam kerja', width: 9, align: 'right', kind: 'minutes' },
      { key: 'method', header: 'Metode', width: 9 },
    ],
    rows: input.rows.map((r, i) => ({
      ...employeeCells(r.employee, i),
      shift: r.shift?.code ?? null,
      state:
        r.status &&
        !['PRESENT', 'LATE', 'EARLY_LEAVE', 'ABSENT', 'FORGOT_CHECKOUT'].includes(r.status)
          ? ATTENDANCE_STATUS_LABEL[r.status as AttendanceStatus]
          : r.stateLabel,
      checkIn: clock(r.checkInAt, input.timeZone),
      checkOut: clock(r.checkOutAt, input.timeZone),
      late: r.lateMinutes,
      early: r.earlyLeaveMinutes,
      work: r.workMinutes,
      method: r.source ? `${r.source}${r.isRemote ? ' (WFH)' : ''}` : null,
    })),
    notes: [
      `Karyawan: ${input.summary.employees} · Hadir: ${input.summary.present} · Terlambat: ${input.summary.late} · Tidak hadir: ${input.summary.absent} · Cuti/izin: ${input.summary.excused} · Belum absen: ${input.summary.notCheckedIn}`,
      'Jam dalam zona waktu perusahaan. Kolom durasi di Excel dalam menit.',
    ],
  };
}

const RECAP_COLUMNS: ReportColumn[] = [
  { key: 'workingDays', header: 'Hari kerja', width: 7, align: 'right', kind: 'number' },
  { key: 'present', header: 'Hadir', width: 6, align: 'right', kind: 'number' },
  { key: 'late', header: 'Telat (x)', width: 6, align: 'right', kind: 'number' },
  { key: 'lateMinutes', header: 'Telat (durasi)', width: 9, align: 'right', kind: 'minutes' },
  { key: 'earlyLeave', header: 'Plg cepat (x)', width: 7, align: 'right', kind: 'number' },
  {
    key: 'earlyLeaveMinutes',
    header: 'Plg cepat (durasi)',
    width: 9,
    align: 'right',
    kind: 'minutes',
  },
  { key: 'absent', header: 'Alpa', width: 5, align: 'right', kind: 'number' },
  { key: 'leave', header: 'Cuti', width: 5, align: 'right', kind: 'number' },
  { key: 'permit', header: 'Izin', width: 5, align: 'right', kind: 'number' },
  { key: 'sick', header: 'Sakit', width: 5, align: 'right', kind: 'number' },
  { key: 'businessTrip', header: 'Dinas', width: 5, align: 'right', kind: 'number' },
  { key: 'forgotCheckout', header: 'Lupa plg', width: 6, align: 'right', kind: 'number' },
  { key: 'workMinutes', header: 'Jam kerja', width: 9, align: 'right', kind: 'minutes' },
  { key: 'overtimeMinutes', header: 'Lembur', width: 8, align: 'right', kind: 'minutes' },
  { key: 'attendanceRate', header: '% Hadir', width: 6, align: 'right', kind: 'percent' },
];

const recapCells = (r: RecapRow) =>
  Object.fromEntries(RECAP_COLUMNS.map((c) => [c.key, r[c.key as keyof RecapRow] as CellValue]));

export function monthlyTable(input: {
  company: string;
  timeZone: string;
  from: string;
  to: string;
  generatedAt: Date;
  rows: { employee: EmployeeRefLike; recap: RecapRow }[];
  totals: RecapRow;
}): ReportTable {
  return {
    ...header(
      'MONTHLY',
      input.company,
      periodLabel(input.from, input.to),
      input.generatedAt,
      input.timeZone,
    ),
    columns: [...EMPLOYEE_COLUMNS, ...RECAP_COLUMNS],
    rows: input.rows.map((r, i) => ({ ...employeeCells(r.employee, i), ...recapCells(r.recap) })),
    totals: { fullName: 'Total', ...recapCells(input.totals) },
    notes: [
      'Alpa = status tidak hadir + hari kerja yang sudah lewat tanpa catatan absensi.',
      'Lembur = menit lembur yang disetujui. % Hadir = hadir ÷ (hari kerja lewat − cuti/izin/sakit/dinas).',
    ],
  };
}

export function disciplineTable(input: {
  company: string;
  timeZone: string;
  from: string;
  to: string;
  generatedAt: Date;
  rows: { employee: EmployeeRefLike; recap: RecapRow; averageLateMinutes: number }[];
}): ReportTable {
  return {
    ...header(
      'DISCIPLINE',
      input.company,
      periodLabel(input.from, input.to),
      input.generatedAt,
      input.timeZone,
    ),
    columns: [
      ...EMPLOYEE_COLUMNS,
      { key: 'workingDays', header: 'Hari kerja', width: 7, align: 'right', kind: 'number' },
      { key: 'late', header: 'Telat (x)', width: 7, align: 'right', kind: 'number' },
      { key: 'lateMinutes', header: 'Total telat', width: 9, align: 'right', kind: 'minutes' },
      { key: 'averageLate', header: 'Rata-rata telat', width: 9, align: 'right', kind: 'minutes' },
      { key: 'earlyLeave', header: 'Plg cepat (x)', width: 8, align: 'right', kind: 'number' },
      {
        key: 'earlyLeaveMinutes',
        header: 'Total plg cepat',
        width: 9,
        align: 'right',
        kind: 'minutes',
      },
      { key: 'absent', header: 'Alpa', width: 6, align: 'right', kind: 'number' },
      { key: 'forgotCheckout', header: 'Lupa plg', width: 6, align: 'right', kind: 'number' },
      { key: 'attendanceRate', header: '% Hadir', width: 7, align: 'right', kind: 'percent' },
    ],
    rows: input.rows.map((r, i) => ({
      ...employeeCells(r.employee, i),
      workingDays: r.recap.workingDays,
      late: r.recap.late,
      lateMinutes: r.recap.lateMinutes,
      averageLate: r.averageLateMinutes,
      earlyLeave: r.recap.earlyLeave,
      earlyLeaveMinutes: r.recap.earlyLeaveMinutes,
      absent: r.recap.absent,
      forgotCheckout: r.recap.forgotCheckout,
      attendanceRate: r.recap.attendanceRate,
    })),
    notes: [
      'Diurutkan dari pelanggaran terbanyak. Hanya karyawan dengan keterlambatan/ketidakhadiran.',
    ],
  };
}

export function faceRejectionTable(input: {
  company: string;
  timeZone: string;
  from: string;
  to: string;
  generatedAt: Date;
  rows: {
    occurredAt: string;
    employee: { employeeNo: string; fullName: string } | null;
    method: string;
    type: string;
    rejectReason: string | null;
    reasonLabel: string;
    faceScore: number | null;
    livenessScore: number | null;
    workLocation: string | null;
  }[];
  summary: { rejected: number; spoofSuspected: number; faceAttempts: number; frr: number | null };
}): ReportTable {
  const score = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);
  return {
    ...header(
      'FACE_REJECTIONS',
      input.company,
      periodLabel(input.from, input.to),
      input.generatedAt,
      input.timeZone,
    ),
    columns: [
      { key: 'no', header: 'No', width: 4, align: 'right', kind: 'number' },
      { key: 'time', header: 'Waktu', width: 14 },
      { key: 'employeeNo', header: 'NIK', width: 10 },
      { key: 'fullName', header: 'Nama', width: 20 },
      { key: 'method', header: 'Metode', width: 7 },
      { key: 'type', header: 'Jenis', width: 6 },
      { key: 'reason', header: 'Alasan', width: 18 },
      { key: 'faceScore', header: 'Skor wajah', width: 7, align: 'right', kind: 'number' },
      { key: 'liveness', header: 'Skor liveness', width: 8, align: 'right', kind: 'number' },
      { key: 'location', header: 'Lokasi', width: 14 },
    ],
    rows: input.rows.map((r, i) => ({
      no: i + 1,
      time: dateTime(r.occurredAt, input.timeZone),
      employeeNo: r.employee?.employeeNo ?? null,
      fullName: r.employee?.fullName ?? 'Tidak dikenal',
      method: r.method,
      type: r.type === 'IN' ? 'Masuk' : 'Pulang',
      reason: r.rejectReason ?? null,
      faceScore: score(r.faceScore),
      liveness: score(r.livenessScore),
      location: r.workLocation,
    })),
    notes: [
      `Ditolak: ${input.summary.rejected} · Dugaan spoofing: ${input.summary.spoofSuspected} · Percobaan wajah: ${input.summary.faceAttempts} · Perkiraan FRR: ${input.summary.frr ?? '—'}%`,
      'FRR = penolakan FACE_MISMATCH/FACE_NOT_RECOGNIZED/FACE_QUALITY karyawan dikenal ÷ semua percobaan wajah.',
    ],
  };
}
