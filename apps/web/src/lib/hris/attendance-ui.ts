import type { AttendanceLogResult, AttendanceStatus } from '@hris/shared';
import type { DailyState } from './types';

/** Warna badge status absensi. */
export const STATUS_TONE: Record<
  AttendanceStatus,
  'success' | 'warning' | 'danger' | 'info' | 'neutral'
> = {
  PRESENT: 'success',
  LATE: 'warning',
  EARLY_LEAVE: 'warning',
  ABSENT: 'danger',
  LEAVE: 'info',
  PERMIT: 'info',
  SICK: 'info',
  HOLIDAY: 'neutral',
  BUSINESS_TRIP: 'info',
  FORGOT_CHECKOUT: 'danger',
};

export const RESULT_TONE: Record<AttendanceLogResult, 'success' | 'warning' | 'danger'> = {
  ACCEPTED: 'success',
  PENDING_REVIEW: 'warning',
  REJECTED: 'danger',
};

/** Latar sel kalender riwayat. */
export const STATUS_CELL: Record<AttendanceStatus, string> = {
  PRESENT: 'bg-emerald-500/15 border-emerald-500/40',
  LATE: 'bg-amber-500/15 border-amber-500/40',
  EARLY_LEAVE: 'bg-amber-500/15 border-amber-500/40',
  ABSENT: 'bg-red-500/15 border-red-500/40',
  LEAVE: 'bg-sky-500/15 border-sky-500/40',
  PERMIT: 'bg-sky-500/15 border-sky-500/40',
  SICK: 'bg-sky-500/15 border-sky-500/40',
  HOLIDAY: 'bg-muted',
  BUSINESS_TRIP: 'bg-sky-500/15 border-sky-500/40',
  FORGOT_CHECKOUT: 'bg-red-500/15 border-red-500/40',
};

const timeFormatter = new Intl.DateTimeFormat('id-ID', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Jakarta',
});

/** ISO → "08.05" (WIB). */
export function formatTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : timeFormatter.format(date);
}

/** 480 → "08:00". */
export function minuteToTime(minute: number): string {
  const m = ((minute % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 545 → "9 j 5 m". */
export function formatDuration(minutes: number): string {
  if (!minutes) return '0 m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} j` : '', m ? `${m} m` : ''].filter(Boolean).join(' ');
}

export interface GeoReading {
  latitude: number;
  longitude: number;
  accuracy: number;
}

/** Ambil lokasi GPS akurasi tinggi (browser). */
export function readLocation(timeoutMs = 15_000): Promise<GeoReading> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Perangkat tidak mendukung lokasi (GPS).'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: Math.round(position.coords.accuracy),
        }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? 'Izin lokasi ditolak. Izinkan akses lokasi di pengaturan browser, lalu coba lagi.'
              : error.code === error.TIMEOUT
                ? 'Lokasi belum didapat. Pastikan GPS aktif dan coba di tempat terbuka.'
                : 'Lokasi tidak tersedia. Aktifkan GPS lalu coba lagi.',
          ),
        ),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    );
  });
}

/** Kunci idempotensi per percobaan (dipakai ulang saat kirim ulang karena jaringan). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

/** Warna badge status harian laporan/dasbor. */
export const STATE_TONE: Record<DailyState, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> =
  {
    PRESENT: 'success',
    LATE: 'warning',
    EARLY_LEAVE: 'warning',
    FORGOT_CHECKOUT: 'danger',
    ABSENT: 'danger',
    EXCUSED: 'info',
    NOT_CHECKED_IN: 'neutral',
    OFF: 'neutral',
  };
