/**
 * Enum domain yang dipakai bersama oleh api & web.
 * Ditulis sebagai objek `as const` (bukan TS `enum`) agar aman untuk isolatedModules
 * dan dapat diiterasi untuk dropdown di frontend.
 */

export const Role = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  HR_ADMIN: 'HR_ADMIN',
  MANAGER: 'MANAGER',
  EMPLOYEE: 'EMPLOYEE',
  KIOSK: 'KIOSK',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

export const EmploymentStatus = {
  PERMANENT: 'PERMANENT',
  CONTRACT: 'CONTRACT',
  PROBATION: 'PROBATION',
  INTERN: 'INTERN',
} as const;
export type EmploymentStatus = (typeof EmploymentStatus)[keyof typeof EmploymentStatus];

export const AttendanceStatus = {
  PRESENT: 'PRESENT',
  LATE: 'LATE',
  EARLY_LEAVE: 'EARLY_LEAVE',
  ABSENT: 'ABSENT',
  LEAVE: 'LEAVE',
  PERMIT: 'PERMIT',
  SICK: 'SICK',
  HOLIDAY: 'HOLIDAY',
  BUSINESS_TRIP: 'BUSINESS_TRIP',
  FORGOT_CHECKOUT: 'FORGOT_CHECKOUT',
} as const;
export type AttendanceStatus = (typeof AttendanceStatus)[keyof typeof AttendanceStatus];

export const AttendanceMethod = {
  FACE: 'FACE',
  KIOSK: 'KIOSK',
  PIN_PHOTO: 'PIN_PHOTO',
  QR_PHOTO: 'QR_PHOTO',
  MANUAL: 'MANUAL',
} as const;
export type AttendanceMethod = (typeof AttendanceMethod)[keyof typeof AttendanceMethod];

export const AttendanceLogType = {
  IN: 'IN',
  OUT: 'OUT',
} as const;
export type AttendanceLogType = (typeof AttendanceLogType)[keyof typeof AttendanceLogType];

export const AttendanceLogResult = {
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  PENDING_REVIEW: 'PENDING_REVIEW',
} as const;
export type AttendanceLogResult = (typeof AttendanceLogResult)[keyof typeof AttendanceLogResult];

export const FaceStatus = {
  NOT_ENROLLED: 'NOT_ENROLLED',
  PENDING: 'PENDING',
  ACTIVE: 'ACTIVE',
  REJECTED: 'REJECTED',
} as const;
export type FaceStatus = (typeof FaceStatus)[keyof typeof FaceStatus];

export const FaceTemplateSource = {
  SELF: 'SELF',
  HR: 'HR',
} as const;
export type FaceTemplateSource = (typeof FaceTemplateSource)[keyof typeof FaceTemplateSource];

/** Arah wajah pada foto enrollment (dilihat dari karyawan: LEFT = menoleh ke kiri). */
export const FacePose = {
  FRONT: 'FRONT',
  LEFT: 'LEFT',
  RIGHT: 'RIGHT',
} as const;
export type FacePose = (typeof FacePose)[keyof typeof FacePose];

export const RequestStatus = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
} as const;
export type RequestStatus = (typeof RequestStatus)[keyof typeof RequestStatus];

/** Label Bahasa Indonesia untuk status absensi (dipakai di UI & laporan). */
export const ATTENDANCE_STATUS_LABEL: Record<AttendanceStatus, string> = {
  PRESENT: 'Hadir',
  LATE: 'Terlambat',
  EARLY_LEAVE: 'Pulang Cepat',
  ABSENT: 'Tidak Hadir',
  LEAVE: 'Cuti',
  PERMIT: 'Izin',
  SICK: 'Sakit',
  HOLIDAY: 'Libur',
  BUSINESS_TRIP: 'Dinas',
  FORGOT_CHECKOUT: 'Lupa Check-out',
};

export const Gender = {
  MALE: 'MALE',
  FEMALE: 'FEMALE',
} as const;
export type Gender = (typeof Gender)[keyof typeof Gender];

export const EMPLOYMENT_STATUS_LABEL: Record<EmploymentStatus, string> = {
  PERMANENT: 'Tetap',
  CONTRACT: 'Kontrak',
  PROBATION: 'Masa Percobaan',
  INTERN: 'Magang',
};

export const GENDER_LABEL: Record<Gender, string> = {
  MALE: 'Laki-laki',
  FEMALE: 'Perempuan',
};

export const FACE_STATUS_LABEL: Record<FaceStatus, string> = {
  NOT_ENROLLED: 'Belum terdaftar',
  PENDING: 'Menunggu verifikasi',
  ACTIVE: 'Aktif',
  REJECTED: 'Ditolak',
};

export const FACE_POSE_LABEL: Record<FacePose, string> = {
  FRONT: 'Menghadap depan',
  LEFT: 'Sedikit menoleh ke kiri',
  RIGHT: 'Sedikit menoleh ke kanan',
};

export const FACE_SOURCE_LABEL: Record<FaceTemplateSource, string> = {
  SELF: 'Mandiri',
  HR: 'Didampingi HR',
};

export const HolidayType = {
  NATIONAL: 'NATIONAL',
  COLLECTIVE_LEAVE: 'COLLECTIVE_LEAVE',
  COMPANY: 'COMPANY',
} as const;
export type HolidayType = (typeof HolidayType)[keyof typeof HolidayType];

export const HOLIDAY_TYPE_LABEL: Record<HolidayType, string> = {
  NATIONAL: 'Libur nasional',
  COLLECTIVE_LEAVE: 'Cuti bersama',
  COMPANY: 'Libur perusahaan',
};
