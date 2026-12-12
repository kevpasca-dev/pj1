/**
 * Audit log (T-10.01): kunci yang nilainya tidak pernah disimpan ke audit log. Dicocokkan per
 * kata nama kunci camelCase/snake_case tanpa memperhatikan huruf besar/kecil (mis. `newPassword`,
 * `attendance_pin_hash`). Isi biner (foto, file) selalu dibuang terpisah.
 */
export const AUDIT_REDACTED_KEYS = [
  'password',
  'token',
  'secret',
  'pin',
  'otp',
  'embedding',
  'authorization',
  'cookie',
  'p256dh',
  'auth',
  'credential',
  'signature',
] as const;

export const AUDIT_REDACTED = '[DISAMARKAN]';

/** Aksi autentikasi yang dicatat langsung oleh layanan auth. */
export const AUTH_AUDIT_ACTIONS = [
  'auth.login',
  'auth.login_failed',
  'auth.logout',
  'auth.logout_all',
  'auth.password_changed',
  'auth.password_reset',
] as const;

/** Label entitas untuk tampilan audit log. */
export const AUDIT_ENTITY_LABEL: Record<string, string> = {
  auth: 'Autentikasi',
  user: 'Pengguna',
  role: 'Peran',
  employee: 'Karyawan',
  company: 'Perusahaan',
  department: 'Departemen',
  position: 'Jabatan',
  work_location: 'Lokasi kerja',
  shift: 'Shift',
  schedule: 'Jadwal',
  holiday: 'Hari libur',
  face: 'Data wajah',
  attendance: 'Absensi',
  device: 'Perangkat',
  leave: 'Cuti',
  overtime: 'Lembur',
  correction: 'Koreksi absensi',
  approval: 'Persetujuan',
  approval_flow: 'Alur persetujuan',
  delegation: 'Delegasi',
  settings: 'Pengaturan',
  report: 'Laporan',
  privacy: 'Privasi',
  audit: 'Audit log',
};

/** Format unduhan data pribadi (hak akses subjek data, T-10.06). */
export const PERSONAL_DATA_EXPORT_VERSION = '1';
/** Batas baris per jenis data dalam unduhan data pribadi. */
export const PERSONAL_DATA_EXPORT_MAX_ROWS = 20_000;
