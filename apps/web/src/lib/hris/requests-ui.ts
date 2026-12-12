import type { RequestStatusValue } from './types';

export const REQUEST_STATUS_TONE: Record<
  RequestStatusValue,
  'neutral' | 'success' | 'warning' | 'danger'
> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

export const SKIP_REASON_LABEL = {
  HOLIDAY: 'Hari libur',
  DAY_OFF: 'Hari off (jadwal)',
  WEEKEND: 'Akhir pekan',
} as const;

/** 2.5 → "2,5 hari". */
export function formatDays(days: number | null | undefined): string {
  if (days === null || days === undefined) return '—';
  return `${days.toLocaleString('id-ID', { maximumFractionDigits: 1 })} hari`;
}

/** 150 → "2 j 30 m". */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h} j ${m} m` : `${h} jam`) : `${m} menit`;
}

/** Rentang tanggal ringkas "3–5 Desember 2026" / "3 Desember 2026". */
export function formatDateRange(start: string, end: string): string {
  const fmt = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('id-ID', { ...options, timeZone: 'UTC' }).format(
      new Date(`${value}T00:00:00Z`),
    );
  const full: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
  if (start === end) return fmt(start, full);
  if (start.slice(0, 7) === end.slice(0, 7)) {
    return `${Number(start.slice(8))}–${fmt(end, full)}`;
  }
  return `${fmt(start, { day: 'numeric', month: 'short' })} – ${fmt(end, full)}`;
}
