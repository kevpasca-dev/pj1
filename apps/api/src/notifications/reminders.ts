import type { ShiftWindow } from '../scheduling/schedule-core.js';

/** Lama jendela pengiriman pengingat pulang setelah waktunya tiba (job berjalan tiap 5 menit). */
export const CHECK_OUT_REMINDER_SPAN_MIN = 60;

/** Pengingat absen masuk: N menit sebelum shift mulai sampai jam mulai (T-08.05). */
export function checkInReminderDue(now: Date, window: ShiftWindow, minutesBefore: number) {
  if (minutesBefore <= 0) return false;
  const t = now.getTime();
  return t >= window.start.getTime() - minutesBefore * 60_000 && t < window.start.getTime();
}

/** Pengingat lupa check-out: N menit setelah jam pulang, selama satu jam berikutnya. */
export function checkOutReminderDue(now: Date, window: ShiftWindow, minutesAfter: number) {
  if (minutesAfter <= 0) return false;
  const from = window.end.getTime() + minutesAfter * 60_000;
  const t = now.getTime();
  return t >= from && t < from + CHECK_OUT_REMINDER_SPAN_MIN * 60_000;
}

/** Format jam lokal "HH:mm" untuk teks pengingat. */
export function localClock(at: Date, timeZone: string) {
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  })
    .format(at)
    .replace('.', ':');
}
