/**
 * Utilitas tanggal & jam untuk jadwal kerja.
 *
 * Konvensi:
 * - "Tanggal" adalah string `YYYY-MM-DD` tanpa zona waktu (tanggal kalender lokal).
 * - Jam dalam sehari disimpan sebagai menit sejak tengah malam (0..1439).
 * - Instant (titik waktu) selalu `Date` UTC; konversi memakai zona waktu IANA lewat `Intl`,
 *   sehingga benar juga untuk zona yang memakai DST walau WIB/WITA/WIT tidak.
 */

export const MINUTES_PER_DAY = 1440;
const MS_PER_DAY = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "08:30" → 510. Null bila format tidak valid. */
export function parseTimeOfDay(value: string): number | null {
  const match = TIME_RE.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** 510 → "08:30". Nilai di luar 0..1439 dibungkus ke dalam sehari. */
export function formatTimeOfDay(minutes: number): string {
  const m = ((Math.round(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Durasi shift dalam menit; shift lintas tengah malam bila jam pulang ≤ jam masuk. */
export function shiftDurationMinutes(startMinute: number, endMinute: number): number {
  const diff = endMinute - startMinute;
  return diff > 0 ? diff : diff + MINUTES_PER_DAY;
}

function dateToUtcMs(date: string): number {
  const match = DATE_RE.exec(date);
  if (!match) throw new RangeError(`Tanggal tidak valid: ${date}`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function utcMsToDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return utcMsToDate(dateToUtcMs(date) + days * MS_PER_DAY);
}

/** Selisih hari `a - b`. */
export function diffDays(a: string, b: string): number {
  return Math.round((dateToUtcMs(a) - dateToUtcMs(b)) / MS_PER_DAY);
}

/** Hari dalam minggu ala ISO dengan indeks 0 = Senin … 6 = Minggu. */
export function weekdayIndex(date: string): number {
  return (new Date(dateToUtcMs(date)).getUTCDay() + 6) % 7;
}

/** Senin pada minggu yang sama (atau tanggal itu sendiri bila Senin). */
export function startOfIsoWeek(date: string): string {
  return addDays(date, -weekdayIndex(date));
}

/** Semua tanggal dari `from` sampai `to` (inklusif). */
export function dateRange(from: string, to: string): string[] {
  const days = diffDays(to, from);
  return Array.from({ length: Math.max(0, days + 1) }, (_, i) => addDays(from, i));
}

/** Modulo yang selalu non-negatif. */
export function positiveMod(value: number, mod: number): number {
  return ((value % mod) + mod) % mod;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(instant: Date, timeZone: string): WallClock {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
    second: parts.second!,
  };
}

/** Selisih (menit) jam lokal terhadap UTC pada instant tertentu, mis. WIB = 420. */
export function timezoneOffsetMinutes(instant: Date, timeZone: string): number {
  const c = wallClock(instant, timeZone);
  const asUtc = Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second);
  const truncated = Math.floor(instant.getTime() / 1000) * 1000;
  return Math.round((asUtc - truncated) / 60_000);
}

/** Tanggal & menit lokal dari sebuah instant. */
export function zonedDateTime(instant: Date, timeZone: string): { date: string; minute: number } {
  const c = wallClock(instant, timeZone);
  const date = `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
  return { date, minute: c.hour * 60 + c.minute };
}

/** Tanggal lokal (YYYY-MM-DD) dari sebuah instant. */
export function zonedDate(instant: Date, timeZone: string): string {
  return zonedDateTime(instant, timeZone).date;
}

/**
 * Instant UTC untuk tanggal + menit lokal di zona tertentu.
 * `minuteOfDay` boleh ≥ 1440 (mis. jam pulang shift malam di hari berikutnya).
 */
export function zonedTimeToUtc(date: string, minuteOfDay: number, timeZone: string): Date {
  const naive = dateToUtcMs(date) + minuteOfDay * 60_000;
  // Dua iterasi cukup untuk menyesuaikan offset di sekitar pergantian DST.
  let offset = timezoneOffsetMinutes(new Date(naive), timeZone);
  let result = naive - offset * 60_000;
  const corrected = timezoneOffsetMinutes(new Date(result), timeZone);
  if (corrected !== offset) {
    offset = corrected;
    result = naive - offset * 60_000;
  }
  return new Date(result);
}
