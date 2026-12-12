/** Prefix seluruh endpoint REST API. */
export const API_PREFIX = 'api';
export const API_VERSION = '1';

/**
 * Nilai default konfigurasi (PRD §16.1). Nilai final per perusahaan disimpan
 * di pengaturan perusahaan.
 *
 * Ambang wajah = cosine similarity embedding SFace (128-d). OpenCV Zoo memakai 0,363 sebagai
 * batas "orang yang sama"; default di sini sedikit lebih ketat dan WAJIB dikalibrasi ulang
 * dengan `pnpm --filter @hris/api face:eval` (T-05.12) sebelum produksi.
 */
export const DEFAULT_SETTINGS = {
  face: {
    /** Verifikasi 1:1 (absen wajah karyawan yang login). */
    verifyThreshold: 0.4,
    /** Identifikasi 1:N (kiosk) — lebih ketat. */
    identifyThreshold: 0.48,
    /** Selisih minimal kandidat teratas vs kedua pada 1:N. */
    identifyMargin: 0.06,
    /** Enrollment ditahan untuk review HR bila mirip karyawan lain di atas ambang ini (T-05.07). */
    duplicateThreshold: 0.45,
    /** Enrollment mandiri harus disetujui HR (FR-FACE-06). */
    requireHrApproval: true,
    livenessMinScore: 0.8,
    enrollPhotosMin: 3,
    enrollPhotosMax: 5,
    embeddingDimensions: 128,
  },
  geo: {
    maxAccuracyM: 100,
    defaultRadiusM: 150,
  },
  attendance: {
    photoRetentionDays: 90,
    challengeTtlSec: 60,
    /** Jumlah aksi liveness acak per absen (T-06.01). */
    challengeSteps: 2,
    /** Metode yang diizinkan (FR-ATT-01). */
    methods: { face: true, pinPhoto: true, qrPhoto: true, kiosk: true },
    /** Di atas kecepatan ini antar dua absen ditandai perpindahan tidak wajar (T-06.09). */
    maxTravelSpeedKmh: 150,
    /** PIN salah berturut-turut sebelum dikunci sementara. */
    pinMaxAttempts: 5,
    pinLockMinutes: 15,
    /** Masa berlaku QR dinamis di layar kiosk. */
    qrRotateSec: 30,
    /** Job malam menandai TIDAK_HADIR & LUPA_CHECKOUT (T-06.12). */
    autoAbsent: true,
  },
  notifications: {
    /** Pengingat absen masuk sekian menit sebelum shift (0 = mati) (T-08.05). */
    checkInReminderMin: 10,
    /** Pengingat lupa check-out sekian menit setelah jam pulang shift (0 = mati). */
    checkOutReminderMin: 30,
    /** Izinkan salinan notifikasi lewat email (preferensi pengguna tetap berlaku). */
    emailEnabled: true,
  },
  privacy: {
    /**
     * Hapus template & data wajah karyawan nonaktif setelah sekian hari sejak akunnya
     * dinonaktifkan (T-10.05). 0 = pada job berikutnya.
     */
    inactiveBiometricDays: 30,
    /** Simpan audit log sekian hari (minimal 1 tahun) lalu hapus otomatis. */
    auditLogRetentionDays: 730,
  },
  auth: {
    maxFailedLogin: 5,
    lockoutMinutes: 15,
    passwordResetTtlMinutes: 30,
    inviteTtlMinutes: 72 * 60,
    /** Device binding (T-02.12): perangkat baru harus disetujui HR sebelum dipakai absen. */
    deviceBindingEnabled: false,
    /** Saat device binding aktif, perangkat pertama karyawan langsung dipercaya. */
    autoTrustFirstDevice: true,
  },
} as const;

type Widen<T> = T extends number
  ? number
  : T extends boolean
    ? boolean
    : T extends string
      ? string
      : { -readonly [K in keyof T]: Widen<T[K]> };
export type CompanySettings = Widen<typeof DEFAULT_SETTINGS>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Gabungkan pengaturan perusahaan (kolom JSON `companies.settings`) dengan nilai default.
 * Kunci yang tidak dikenal atau bertipe salah diabaikan.
 */
export function resolveCompanySettings(raw: unknown): CompanySettings {
  const merge = (defaults: Record<string, unknown>, override: unknown): Record<string, unknown> => {
    const result: Record<string, unknown> = {};
    const source = isPlainObject(override) ? override : {};
    for (const [key, defaultValue] of Object.entries(defaults)) {
      const value = source[key];
      if (isPlainObject(defaultValue)) result[key] = merge(defaultValue, value);
      else result[key] = typeof value === typeof defaultValue ? value : defaultValue;
    }
    return result;
  };
  return merge(DEFAULT_SETTINGS as unknown as Record<string, unknown>, raw) as CompanySettings;
}

export const PAGINATION = {
  defaultPageSize: 20,
  maxPageSize: 100,
} as const;
