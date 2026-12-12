import { describe, expect, it } from 'vitest';
import { easterSundayDate, fixedNationalHolidayDates } from './holidays';
import {
  addDays,
  dateRange,
  diffDays,
  formatTimeOfDay,
  parseTimeOfDay,
  shiftDurationMinutes,
  startOfIsoWeek,
  timezoneOffsetMinutes,
  weekdayIndex,
  zonedDateTime,
  zonedTimeToUtc,
} from './time';

describe('jam dalam sehari', () => {
  it('parse & format HH:MM', () => {
    expect(parseTimeOfDay('08:30')).toBe(510);
    expect(parseTimeOfDay('23:59')).toBe(1439);
    expect(parseTimeOfDay('24:00')).toBeNull();
    expect(parseTimeOfDay('8:30')).toBeNull();
    expect(formatTimeOfDay(510)).toBe('08:30');
    expect(formatTimeOfDay(1500)).toBe('01:00');
  });

  it('durasi shift lintas tengah malam', () => {
    expect(shiftDurationMinutes(480, 1020)).toBe(540);
    expect(shiftDurationMinutes(1320, 360)).toBe(480);
  });
});

describe('aritmetika tanggal', () => {
  it('menambah hari melewati akhir bulan & tahun kabisat', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(diffDays('2027-03-01', '2027-02-01')).toBe(28);
  });

  it('indeks hari (0 = Senin) & awal minggu', () => {
    expect(weekdayIndex('2027-01-04')).toBe(0); // Senin
    expect(weekdayIndex('2027-01-10')).toBe(6); // Minggu
    expect(startOfIsoWeek('2027-01-07')).toBe('2027-01-04');
    expect(dateRange('2027-01-30', '2027-02-02')).toEqual([
      '2027-01-30',
      '2027-01-31',
      '2027-02-01',
      '2027-02-02',
    ]);
  });
});

describe('zona waktu', () => {
  it('offset WIB/WITA/WIT', () => {
    const at = new Date('2027-01-04T00:00:00Z');
    expect(timezoneOffsetMinutes(at, 'Asia/Jakarta')).toBe(420);
    expect(timezoneOffsetMinutes(at, 'Asia/Makassar')).toBe(480);
    expect(timezoneOffsetMinutes(at, 'Asia/Jayapura')).toBe(540);
  });

  it('jam lokal → UTC, termasuk jam pulang di hari berikutnya', () => {
    expect(zonedTimeToUtc('2027-01-04', 480, 'Asia/Jakarta').toISOString()).toBe(
      '2027-01-04T01:00:00.000Z',
    );
    // Shift malam 22:00 + 8 jam → 06:00 WIB tanggal 5 = 23:00 UTC tanggal 4.
    expect(zonedTimeToUtc('2027-01-04', 1320 + 480, 'Asia/Jakarta').toISOString()).toBe(
      '2027-01-04T23:00:00.000Z',
    );
  });

  it('UTC → tanggal & menit lokal (tanggal bisa berbeda dengan UTC)', () => {
    expect(zonedDateTime(new Date('2027-01-04T23:30:00Z'), 'Asia/Makassar')).toEqual({
      date: '2027-01-05',
      minute: 450,
    });
  });

  it('menyesuaikan DST pada zona yang memakainya', () => {
    // Eropa/Amsterdam pindah ke CEST (UTC+2) pada 28 Maret 2027.
    expect(zonedTimeToUtc('2027-03-29', 540, 'Europe/Amsterdam').toISOString()).toBe(
      '2027-03-29T07:00:00.000Z',
    );
    expect(zonedTimeToUtc('2027-03-26', 540, 'Europe/Amsterdam').toISOString()).toBe(
      '2027-03-26T08:00:00.000Z',
    );
  });
});

describe('hari libur nasional bertanggal pasti', () => {
  it('Paskah & turunannya', () => {
    expect(easterSundayDate(2027)).toBe('2027-03-28');
    const dates = fixedNationalHolidayDates(2027);
    expect(dates.map((d) => d.date)).toEqual([
      '2027-01-01',
      '2027-03-26',
      '2027-03-28',
      '2027-05-01',
      '2027-05-06',
      '2027-06-01',
      '2027-08-17',
      '2027-12-25',
    ]);
  });
});
