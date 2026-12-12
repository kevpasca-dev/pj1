import { describe, expect, it } from 'vitest';
import type { ShiftWindow } from '../scheduling/schedule-core.js';
import { checkInReminderDue, checkOutReminderDue, localClock } from './reminders.js';

const at = (iso: string) => new Date(iso);
const window = {
  workDate: '2026-12-14',
  start: at('2026-12-14T01:00:00Z'), // 08:00 WIB
  end: at('2026-12-14T10:00:00Z'), // 17:00 WIB
} as ShiftWindow;

describe('pengingat absen', () => {
  it('masuk: hanya dalam N menit sebelum shift', () => {
    expect(checkInReminderDue(at('2026-12-14T00:49:00Z'), window, 10)).toBe(false);
    expect(checkInReminderDue(at('2026-12-14T00:50:00Z'), window, 10)).toBe(true);
    expect(checkInReminderDue(at('2026-12-14T00:59:59Z'), window, 10)).toBe(true);
    expect(checkInReminderDue(at('2026-12-14T01:00:00Z'), window, 10)).toBe(false);
    expect(checkInReminderDue(at('2026-12-14T00:55:00Z'), window, 0)).toBe(false);
  });

  it('pulang: mulai N menit setelah jam pulang, selama satu jam', () => {
    expect(checkOutReminderDue(at('2026-12-14T10:29:00Z'), window, 30)).toBe(false);
    expect(checkOutReminderDue(at('2026-12-14T10:30:00Z'), window, 30)).toBe(true);
    expect(checkOutReminderDue(at('2026-12-14T11:29:00Z'), window, 30)).toBe(true);
    expect(checkOutReminderDue(at('2026-12-14T11:30:00Z'), window, 30)).toBe(false);
  });

  it('jam lokal', () => {
    expect(localClock(window.start, 'Asia/Jakarta')).toBe('08:00');
    expect(localClock(window.start, 'Asia/Makassar')).toBe('09:00');
  });
});
