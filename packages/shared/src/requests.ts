import type { RequestStatus } from './enums';

// ----------------------------------------------------------------- Persetujuan (mesin inti)

export const ApprovalRequestType = {
  LEAVE: 'LEAVE',
  OVERTIME: 'OVERTIME',
  ATTENDANCE_CORRECTION: 'ATTENDANCE_CORRECTION',
  ATTENDANCE_FALLBACK: 'ATTENDANCE_FALLBACK',
  FACE_ENROLLMENT: 'FACE_ENROLLMENT',
} as const;
export type ApprovalRequestType = (typeof ApprovalRequestType)[keyof typeof ApprovalRequestType];

export const ApproverType = {
  DIRECT_MANAGER: 'DIRECT_MANAGER',
  DEPARTMENT_HEAD: 'DEPARTMENT_HEAD',
  ROLE: 'ROLE',
} as const;
export type ApproverType = (typeof ApproverType)[keyof typeof ApproverType];

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  PENDING: 'Menunggu',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan',
};

export const APPROVAL_REQUEST_TYPE_LABEL: Record<ApprovalRequestType, string> = {
  LEAVE: 'Cuti / izin',
  OVERTIME: 'Lembur',
  ATTENDANCE_CORRECTION: 'Koreksi absensi',
  ATTENDANCE_FALLBACK: 'Absen cadangan',
  FACE_ENROLLMENT: 'Pendaftaran wajah',
};

export const APPROVER_TYPE_LABEL: Record<ApproverType, string> = {
  DIRECT_MANAGER: 'Atasan langsung',
  DEPARTMENT_HEAD: 'Kepala departemen',
  ROLE: 'Peran',
};

// ----------------------------------------------------------------- Cuti

/** Lampiran pengajuan (surat dokter, undangan, dll.). */
export const REQUEST_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;
export const REQUEST_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;

/** Pengajuan cuti/koreksi untuk tanggal lampau dibatasi sekian hari ke belakang. */
export const LEAVE_BACKDATE_MAX_DAYS = 30;
export const CORRECTION_BACKDATE_MAX_DAYS = 30;
/** Rentang maksimal satu pengajuan cuti (hari kalender). */
export const LEAVE_MAX_RANGE_DAYS = 120;

/** Bulatkan ke bawah ke kelipatan 0,5 hari. */
export function floorHalf(value: number): number {
  return Math.floor(value * 2 + 1e-9) / 2;
}

/**
 * Hak cuti setahun (T-07.02).
 * - Karyawan masuk di tengah tahun: proporsional per bulan penuh sejak bulan masuk.
 * - Akrual bulanan: hanya bulan yang sudah berjalan (s.d. `asOfMonth`, 1–12) yang dihitung.
 */
export function computeEntitlement(input: {
  annualQuota: number;
  accrueMonthly: boolean;
  year: number;
  /** "YYYY-MM-DD" */
  joinDate: string;
  /** Bulan berjalan (1–12) untuk akrual; 12 = setahun penuh. */
  asOfMonth: number;
}): number {
  const [joinYear, joinMonth] = input.joinDate.split('-').map(Number) as [number, number];
  if (joinYear > input.year) return 0;
  const firstMonth = joinYear === input.year ? joinMonth : 1;
  const lastMonth = input.accrueMonthly ? Math.min(12, Math.max(0, input.asOfMonth)) : 12;
  const months = Math.max(0, lastMonth - firstMonth + 1);
  return floorHalf((input.annualQuota * months) / 12);
}

export interface LeaveBalanceFigures {
  entitled: number;
  carriedOver: number;
  adjustment: number;
  used: number;
  /** Diajukan & masih menunggu persetujuan. */
  pending: number;
}

/** Sisa yang bisa diajukan = hak + sisa tahun lalu + penyesuaian − terpakai − menunggu. */
export function availableLeave(b: LeaveBalanceFigures): number {
  return Math.round((b.entitled + b.carriedOver + b.adjustment - b.used - b.pending) * 10) / 10;
}

/** Sisa tahun lalu yang dibawa: dibatasi `carryOverMax`, tidak pernah negatif. */
export function computeCarryOver(previousRemaining: number, carryOverMax: number): number {
  return floorHalf(Math.max(0, Math.min(previousRemaining, carryOverMax)));
}
