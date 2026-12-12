/** Konstanta laporan & dasbor (Fase 9). */
export const ReportType = {
  DAILY: 'DAILY',
  MONTHLY: 'MONTHLY',
  DISCIPLINE: 'DISCIPLINE',
  FACE_REJECTIONS: 'FACE_REJECTIONS',
} as const;
export type ReportType = (typeof ReportType)[keyof typeof ReportType];

export const REPORT_TYPE_LABEL: Record<ReportType, string> = {
  DAILY: 'Laporan harian',
  MONTHLY: 'Rekap kehadiran',
  DISCIPLINE: 'Keterlambatan & ketidakhadiran',
  FACE_REJECTIONS: 'Penolakan absen wajah',
};

export const ReportFormat = { XLSX: 'XLSX', PDF: 'PDF' } as const;
export type ReportFormat = (typeof ReportFormat)[keyof typeof ReportFormat];

/** Rentang maksimum satu laporan periode (hari). */
export const REPORT_MAX_DAYS = 92;
/** Batas baris ekspor (perlindungan memori worker). */
export const REPORT_EXPORT_MAX_ROWS = 20_000;
/** Lama tautan unduh ekspor berlaku (detik). */
export const REPORT_DOWNLOAD_TTL_SEC = 600;
/** Lama berkas & status ekspor disimpan (jam). */
export const REPORT_EXPORT_RETENTION_HOURS = 24;

/** Alasan penolakan yang berasal dari pengenalan wajah (FRR & dugaan spoofing, T-09.10). */
export const FACE_REJECT_REASONS = [
  'FACE_QUALITY',
  'LIVENESS_FAILED',
  'SPOOF_SUSPECTED',
  'FACE_MISMATCH',
  'FACE_NOT_RECOGNIZED',
] as const;
export type FaceRejectReason = (typeof FACE_REJECT_REASONS)[number];
/** Alasan yang mengarah ke dugaan pemalsuan (foto/layar/video). */
export const SPOOF_REJECT_REASONS: readonly FaceRejectReason[] = [
  'LIVENESS_FAILED',
  'SPOOF_SUSPECTED',
];

/** Status kehadiran yang dihitung "tidak masuk dengan keterangan". */
export const EXCUSED_STATUSES = ['LEAVE', 'PERMIT', 'SICK', 'BUSINESS_TRIP'] as const;

/** Format menit menjadi "1j 05m". */
export function formatDuration(minutes: number): string {
  const sign = minutes < 0 ? '-' : '';
  const abs = Math.abs(Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return h ? `${sign}${h}j ${String(m).padStart(2, '0')}m` : `${sign}${m}m`;
}
