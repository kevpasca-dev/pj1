import { Role } from './enums';

/**
 * Katalog izin RBAC. Format kunci: "<modul>:<aksi>".
 * Dipakai oleh seed database, guard API (@Permissions), dan menu frontend.
 */
export const PERMISSIONS = {
  // Organisasi
  'company:read': 'Melihat data perusahaan',
  'company:manage': 'Mengubah data & pengaturan perusahaan',
  'organization:read': 'Melihat departemen, jabatan, dan lokasi kerja',
  'organization:manage': 'Mengelola departemen, jabatan, dan lokasi kerja',
  // Karyawan
  'employee:read': 'Melihat data karyawan',
  'employee:manage': 'Menambah, mengubah, dan menonaktifkan karyawan',
  'employee:import': 'Impor karyawan dari Excel',
  // Pengguna & peran
  'user:manage': 'Mengelola akun pengguna',
  'role:manage': 'Mengelola peran dan izin',
  // Wajah
  'face:enroll-self': 'Mendaftarkan wajah sendiri',
  'face:review': 'Meninjau dan menyetujui pendaftaran wajah',
  'face:reset': 'Mereset data wajah karyawan',
  // Jadwal
  'schedule:read': 'Melihat shift, jadwal, dan hari libur',
  'schedule:manage': 'Mengelola shift, jadwal, dan hari libur',
  // Absensi
  'attendance:self': 'Melakukan absen dan melihat riwayat sendiri',
  'attendance:read-team': 'Melihat absensi tim/bawahan',
  'attendance:read-all': 'Melihat absensi semua karyawan',
  'attendance:manual': 'Input dan koreksi absensi secara manual',
  'attendance:review': 'Meninjau absensi fallback (PIN + foto)',
  'attendance:kiosk': 'Mode kiosk: identifikasi wajah 1:N',
  // Pengajuan
  'request:self': 'Mengajukan cuti, izin, lembur, dan koreksi',
  'request:approve': 'Menyetujui atau menolak pengajuan',
  'leave:manage': 'Mengelola jenis cuti dan saldo cuti',
  // Laporan & audit
  'report:read': 'Melihat dan mengekspor laporan',
  'audit:read': 'Melihat audit log',
  'settings:manage': 'Mengubah pengaturan sistem',
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

const EMPLOYEE_PERMISSIONS: Permission[] = [
  'organization:read',
  'schedule:read',
  'face:enroll-self',
  'attendance:self',
  'request:self',
];

/** Izin default untuk setiap peran sistem. */
export const DEFAULT_ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  [Role.SUPER_ADMIN]: ALL_PERMISSIONS,
  [Role.HR_ADMIN]: ALL_PERMISSIONS.filter((p) => p !== 'role:manage' && p !== 'attendance:kiosk'),
  [Role.MANAGER]: [
    ...EMPLOYEE_PERMISSIONS,
    'employee:read',
    'attendance:read-team',
    'attendance:review',
    'request:approve',
    'report:read',
  ],
  [Role.EMPLOYEE]: EMPLOYEE_PERMISSIONS,
  [Role.KIOSK]: ['attendance:kiosk'],
};

export const ROLE_LABEL: Record<Role, string> = {
  [Role.SUPER_ADMIN]: 'Super Admin',
  [Role.HR_ADMIN]: 'HR Admin',
  [Role.MANAGER]: 'Manager',
  [Role.EMPLOYEE]: 'Karyawan',
  [Role.KIOSK]: 'Kiosk',
};
