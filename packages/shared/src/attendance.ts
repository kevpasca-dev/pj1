import type { AttendanceLogResult, AttendanceMethod } from './enums';

// ----------------------------------------------------------------- Label

export const ATTENDANCE_METHOD_LABEL: Record<AttendanceMethod, string> = {
  FACE: 'Wajah',
  KIOSK: 'Kiosk',
  PIN_PHOTO: 'PIN + foto',
  QR_PHOTO: 'QR + foto',
  MANUAL: 'Manual',
};

export const ATTENDANCE_LOG_RESULT_LABEL: Record<AttendanceLogResult, string> = {
  ACCEPTED: 'Diterima',
  REJECTED: 'Ditolak',
  PENDING_REVIEW: 'Menunggu review',
};

// ----------------------------------------------------------------- Liveness aktif (T-06.02)

export const LivenessAction = {
  BLINK: 'BLINK',
  TURN_LEFT: 'TURN_LEFT',
  TURN_RIGHT: 'TURN_RIGHT',
  SMILE: 'SMILE',
} as const;
export type LivenessAction = (typeof LivenessAction)[keyof typeof LivenessAction];

export const LIVENESS_ACTION_INSTRUCTION: Record<LivenessAction, string> = {
  BLINK: 'Kedipkan mata',
  TURN_LEFT: 'Tolehkan kepala ke kiri Anda',
  TURN_RIGHT: 'Tolehkan kepala ke kanan Anda',
  SMILE: 'Tersenyumlah',
};

/**
 * Label frame yang dikirim klien: frame pertama selalu `NEUTRAL` (menghadap depan, dipakai
 * untuk pencocokan wajah & foto bukti), lalu satu frame per aksi tantangan.
 */
export type LivenessFrameLabel = 'NEUTRAL' | LivenessAction;

/** Tantangan dari `POST /attendance/challenge`. */
export interface AttendanceChallenge {
  nonce: string;
  actions: LivenessAction[];
  expiresAt: string;
  ttlSec: number;
}

// ----------------------------------------------------------------- Alasan penolakan

export const AttendanceRejectReason = {
  CHALLENGE_INVALID: 'CHALLENGE_INVALID',
  METHOD_DISABLED: 'METHOD_DISABLED',
  DEVICE_NOT_TRUSTED: 'DEVICE_NOT_TRUSTED',
  NO_LOCATION: 'NO_LOCATION',
  NO_WORK_LOCATION: 'NO_WORK_LOCATION',
  OUTSIDE_AREA: 'OUTSIDE_AREA',
  LOW_ACCURACY: 'LOW_ACCURACY',
  ACCURACY_UNKNOWN: 'ACCURACY_UNKNOWN',
  ALREADY_CHECKED_IN: 'ALREADY_CHECKED_IN',
  NOT_CHECKED_IN: 'NOT_CHECKED_IN',
  ALREADY_CHECKED_OUT: 'ALREADY_CHECKED_OUT',
  TOO_EARLY: 'TOO_EARLY',
  FACE_NOT_ENROLLED: 'FACE_NOT_ENROLLED',
  FACE_QUALITY: 'FACE_QUALITY',
  LIVENESS_FAILED: 'LIVENESS_FAILED',
  SPOOF_SUSPECTED: 'SPOOF_SUSPECTED',
  FACE_MISMATCH: 'FACE_MISMATCH',
  FACE_NOT_RECOGNIZED: 'FACE_NOT_RECOGNIZED',
  FACE_ENGINE_UNAVAILABLE: 'FACE_ENGINE_UNAVAILABLE',
  PIN_NOT_SET: 'PIN_NOT_SET',
  PIN_INVALID: 'PIN_INVALID',
  PIN_LOCKED: 'PIN_LOCKED',
  QR_INVALID: 'QR_INVALID',
  REVIEW_REJECTED: 'REVIEW_REJECTED',
} as const;
export type AttendanceRejectReason =
  (typeof AttendanceRejectReason)[keyof typeof AttendanceRejectReason];

/** Pesan yang jelas untuk karyawan (T-06.13). */
export const ATTENDANCE_REJECT_MESSAGE: Record<AttendanceRejectReason, string> = {
  CHALLENGE_INVALID: 'Sesi absen kedaluwarsa atau sudah dipakai. Ulangi dari awal.',
  METHOD_DISABLED: 'Metode absen ini dinonaktifkan oleh perusahaan.',
  DEVICE_NOT_TRUSTED: 'Perangkat ini belum disetujui HR untuk absen.',
  NO_LOCATION: 'Lokasi tidak terbaca. Izinkan akses lokasi lalu coba lagi.',
  NO_WORK_LOCATION: 'Anda belum memiliki lokasi kerja. Hubungi HR.',
  OUTSIDE_AREA: 'Anda berada di luar area lokasi kerja.',
  LOW_ACCURACY: 'Akurasi GPS terlalu rendah. Coba di area terbuka.',
  ACCURACY_UNKNOWN: 'Akurasi GPS tidak diketahui. Aktifkan lokasi presisi.',
  ALREADY_CHECKED_IN: 'Anda sudah check-in untuk tanggal kerja ini.',
  NOT_CHECKED_IN: 'Anda belum check-in.',
  ALREADY_CHECKED_OUT: 'Anda sudah check-out untuk tanggal kerja ini.',
  TOO_EARLY: 'Belum waktunya check-in untuk shift Anda.',
  FACE_NOT_ENROLLED: 'Wajah belum terdaftar atau belum disetujui. Gunakan metode cadangan.',
  FACE_QUALITY: 'Foto wajah kurang jelas. Pastikan wajah terang dan menghadap kamera.',
  LIVENESS_FAILED: 'Tantangan keaktifan tidak terpenuhi. Ikuti instruksi di layar.',
  SPOOF_SUSPECTED: 'Terindikasi bukan wajah langsung (foto/layar). Ulangi tanpa media lain.',
  FACE_MISMATCH: 'Wajah tidak cocok dengan data terdaftar.',
  FACE_NOT_RECOGNIZED: 'Wajah tidak dikenali. Coba lagi atau gunakan absen cadangan.',
  FACE_ENGINE_UNAVAILABLE: 'Pengenalan wajah sedang tidak tersedia. Gunakan metode cadangan.',
  PIN_NOT_SET: 'PIN absen belum dibuat. Buat PIN di halaman profil.',
  PIN_INVALID: 'PIN salah.',
  PIN_LOCKED: 'Terlalu banyak PIN salah. Coba lagi nanti.',
  QR_INVALID: 'Kode QR tidak valid atau sudah kedaluwarsa. Pindai ulang.',
  REVIEW_REJECTED: 'Absen ditolak peninjau.',
};

// ----------------------------------------------------------------- Anomali (T-06.09)

export const AttendanceFlag = {
  LOW_ACCURACY: 'LOW_ACCURACY',
  IMPOSSIBLE_TRAVEL: 'IMPOSSIBLE_TRAVEL',
  MOCK_LOCATION: 'MOCK_LOCATION',
  REMOTE: 'REMOTE',
  HOLIDAY: 'HOLIDAY',
  REST_DAY: 'REST_DAY',
  NO_SCHEDULE: 'NO_SCHEDULE',
  LOW_LIVENESS: 'LOW_LIVENESS',
} as const;
export type AttendanceFlag = (typeof AttendanceFlag)[keyof typeof AttendanceFlag];

export const ATTENDANCE_FLAG_LABEL: Record<AttendanceFlag, string> = {
  LOW_ACCURACY: 'Akurasi GPS rendah',
  IMPOSSIBLE_TRAVEL: 'Perpindahan tidak wajar',
  MOCK_LOCATION: 'Lokasi palsu terdeteksi',
  REMOTE: 'Absen remote',
  HOLIDAY: 'Hari libur',
  REST_DAY: 'Hari libur pola',
  NO_SCHEDULE: 'Tanpa jadwal',
  LOW_LIVENESS: 'Skor liveness rendah',
};

/** Kecepatan (km/jam) antar dua titik absen; Infinity bila waktu ≤ 0 dan jarak > 0. */
export function travelSpeedKmh(distanceM: number, elapsedMs: number): number {
  if (elapsedMs <= 0) return distanceM > 0 ? Infinity : 0;
  return distanceM / 1000 / (elapsedMs / 3_600_000);
}
